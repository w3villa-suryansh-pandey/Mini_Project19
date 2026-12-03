import { PDFDocument, StandardFonts, rgb } from 'pdf-lib'

const PAGE = { width: 792, height: 612 }
const MARGIN = 42
const COLORS = {
	ink: rgb(0.12, 0.17, 0.27),
	muted: rgb(0.42, 0.48, 0.58),
	blue: rgb(0.29, 0.28, 0.76),
	pale: rgb(0.95, 0.96, 1),
	line: rgb(0.86, 0.88, 0.93),
}

function pdfText(value) {
	return String(value ?? '')
		.normalize('NFKD')
		.replace(/[\u0300-\u036f]/g, '')
		.replace(/[\u2018\u2019]/g, "'")
		.replace(/[\u201c\u201d]/g, '"')
		.replace(/[\u2013\u2014]/g, '-')
		.replace(/[^\x20-\xFF]/g, '?')
}

function periodLabel(period) {
	return ({ week: 'Weekly', month: 'Monthly', year: 'Yearly' })[period] || period
}

function dateLabel(value) {
	return new Date(value).toISOString().slice(0, 10)
}

function currency(amountInPaise) {
	return `INR ${((amountInPaise || 0) / 100).toFixed(2)}`
}

function fitText(value, font, size, maxWidth) {
	const text = pdfText(value)
	if (font.widthOfTextAtSize(text, size) <= maxWidth) return text
	let shortened = text
	while (shortened.length && font.widthOfTextAtSize(`${shortened}...`, size) > maxWidth) shortened = shortened.slice(0, -1)
	return `${shortened}...`
}

function drawTableHeader(page, y, bold) {
	const columns = [
		{ label: 'PLAN', x: MARGIN + 12, width: 170 },
		{ label: 'PLAN ID', x: MARGIN + 190, width: 190 },
		{ label: 'ACTIVE SUBSCRIBERS', x: MARGIN + 388, width: 100 },
		{ label: 'SOLD', x: MARGIN + 496, width: 55 },
		{ label: 'VALUE', x: MARGIN + 563, width: 135 },
	]
	page.drawRectangle({ x: MARGIN, y: y - 24, width: PAGE.width - MARGIN * 2, height: 26, color: COLORS.pale })
	for (const column of columns) {
		page.drawText(column.label, { x: column.x, y: y - 15, size: 7, font: bold, color: COLORS.muted })
	}
	return columns
}

function drawReportPage(pdf, report, regular, bold, plans, pageNumber) {
	const page = pdf.addPage([PAGE.width, PAGE.height])
	const left = MARGIN
	page.drawRectangle({ x: 0, y: PAGE.height - 10, width: PAGE.width, height: 10, color: COLORS.blue })
	page.drawText('ScanIt  /  SUBSCRIPTION REPORT', { x: left, y: PAGE.height - 37, size: 8, font: bold, color: COLORS.blue, characterSpacing: 1 })
	page.drawText(`${periodLabel(report.period)} performance`, { x: left, y: PAGE.height - 68, size: 21, font: bold, color: COLORS.ink })
	page.drawText(`${dateLabel(report.start)} - ${dateLabel(new Date(new Date(report.end).getTime() - 1))}`, {
		x: left, y: PAGE.height - 86, size: 9, font: regular, color: COLORS.muted,
	})
	if (pageNumber > 1) {
		page.drawText('Plan details (continued)', { x: left, y: PAGE.height - 112, size: 10, font: bold, color: COLORS.ink })
		return { page, y: PAGE.height - 131 }
	}

	const summary = report.summary
	const cards = [
		['TOTAL SUBSCRIPTIONS SOLD', summary.subscriptionCount],
		['ACTIVE SUBSCRIBERS', summary.activeSubscribers],
		['SUBSCRIPTION VALUE', currency(summary.subscriptionValueInPaise)],
		['PLANS WITH SALES', plans.filter((plan) => plan.subscriptionCount > 0).length],
	]
	const gap = 10
	const cardWidth = (PAGE.width - MARGIN * 2 - gap * (cards.length - 1)) / cards.length
	const cardY = PAGE.height - 153
	cards.forEach(([label, value], index) => {
		const x = left + index * (cardWidth + gap)
		page.drawRectangle({ x, y: cardY - 47, width: cardWidth, height: 48, color: COLORS.pale, borderColor: COLORS.line, borderWidth: 0.7 })
		page.drawText(label, { x: x + 10, y: cardY - 14, size: 7, font: bold, color: COLORS.muted })
		page.drawText(fitText(value, bold, 13, cardWidth - 20), { x: x + 10, y: cardY - 35, size: 13, font: bold, color: COLORS.blue })
	})
	page.drawText('Plan details', { x: left, y: PAGE.height - 222, size: 11, font: bold, color: COLORS.ink })
	return { page, y: PAGE.height - 239 }
}

export async function downloadAdminReportsPdf(reports) {
	if (!Array.isArray(reports) || !reports.length) throw new Error('Report data is not available for download.')
	const pdf = await PDFDocument.create()
	pdf.setTitle('ScanIt subscription reports')
	pdf.setSubject('Weekly, monthly, and yearly subscription sales by plan')
	pdf.setCreator('ScanIt Admin')
	const regular = await pdf.embedFont(StandardFonts.Helvetica)
	const bold = await pdf.embedFont(StandardFonts.HelveticaBold)
	const allPages = []

	for (const report of reports) {
		const plans = report.plans || []
		const chunks = plans.length ? Array.from({ length: Math.ceil(plans.length / 12) }, (_, index) => plans.slice(index * 12, (index + 1) * 12)) : [[]]
		for (let chunkIndex = 0; chunkIndex < chunks.length; chunkIndex += 1) {
			const { page, y: startY } = drawReportPage(pdf, report, regular, bold, plans, chunkIndex + 1)
			allPages.push(page)
			let y = startY
			const columns = drawTableHeader(page, y, bold)
			y -= 24
			const currentPlans = chunks[chunkIndex]
			if (!currentPlans.length) {
				page.drawText('No plan sales were recorded for this period.', { x: MARGIN + 12, y: y - 17, size: 9, font: regular, color: COLORS.muted })
			} else {
				currentPlans.forEach((plan, index) => {
					if (index % 2 === 1) page.drawRectangle({ x: MARGIN, y: y - 25, width: PAGE.width - MARGIN * 2, height: 26, color: rgb(0.98, 0.985, 1) })
					const values = [
						fitText(plan.planName || 'Unnamed plan', regular, 8, columns[0].width),
						fitText(plan.planId || 'N/A', regular, 7.5, columns[1].width),
						String(plan.subscribers || 0),
						String(plan.subscriptionCount || 0),
						currency(plan.subscriptionValueInPaise),
					]
					values.forEach((value, valueIndex) => {
						page.drawText(value, {
							x: columns[valueIndex].x,
							y: y - 16,
							size: valueIndex === 1 ? 7.5 : 8,
							font: valueIndex === 4 ? bold : regular,
							color: valueIndex === 4 ? COLORS.blue : COLORS.ink,
						})
					})
					page.drawLine({ start: { x: MARGIN, y: y - 26 }, end: { x: PAGE.width - MARGIN, y: y - 26 }, thickness: 0.45, color: COLORS.line })
					y -= 26
				})
			}
		}
	}

	allPages.forEach((page, index) => {
		page.drawLine({ start: { x: MARGIN, y: 28 }, end: { x: PAGE.width - MARGIN, y: 28 }, thickness: 0.6, color: COLORS.line })
		page.drawText(`ScanIt  |  Generated ${new Date().toISOString().slice(0, 10)}`, { x: MARGIN, y: 15, size: 7, font: regular, color: COLORS.muted })
		const pageLabel = `Page ${index + 1} of ${allPages.length}`
		page.drawText(pageLabel, { x: PAGE.width - MARGIN - regular.widthOfTextAtSize(pageLabel, 7), y: 15, size: 7, font: regular, color: COLORS.muted })
	})

	const bytes = await pdf.save()
	const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }))
	const link = document.createElement('a')
	link.href = url
	link.download = `scanit-subscription-reports-${new Date().toISOString().slice(0, 10)}.pdf`
	document.body.append(link)
	link.click()
	link.remove()
	setTimeout(() => URL.revokeObjectURL(url), 1000)
}
