import { useEffect, useRef, useState } from 'react'
import { convertDocxToPdf } from '../../utils/docxToPdf.js'
import { FeatureAccessNotice, useFeatureAccess } from '../../utils/featureAccess.jsx'
import { loadFeatureWork, saveFeatureWork } from '../../utils/featureWork.js'


const MAX_FILE_SIZE = 100 * 1024 * 1024
const MAX_IMAGE_PIXELS = 25 * 1000 * 1000
const CONVERSION_ANIMATION_MS = 2400
const IMAGE_ACCEPT = 'image/jpeg,image/png,image/webp,image/bmp,image/svg+xml,.jpg,.jpeg,.png,.webp,.bmp,.svg'
const IMAGE_EXTENSIONS = /\.(jpe?g|png|webp|bmp|svg)$/i
const DOCX_EXTENSIONS = /\.docx$/i
const CONVERSION_MODES = [
	{ id: 'images-to-pdf', label: 'Images to PDF', description: 'Combine images into a PDF' },
	{ id: 'pdf-to-images', label: 'PDF to images', description: 'Save each PDF page as an image' },
	{ id: 'image-format', label: 'Image format', description: 'Convert images to JPG, PNG, or WebP' },
	{ id: 'docx-to-pdf', label: 'DOCX to PDF', description: 'Convert Word documents to visual PDFs' },
]
const IMAGE_FORMATS = {
	jpg: { mime: 'image/jpeg', extension: 'jpg' },
	png: { mime: 'image/png', extension: 'png' },
	webp: { mime: 'image/webp', extension: 'webp' },
}

function formatFileSize(size) {
	if (size < 1024) return `${size} B`
	if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`
	return `${(size / (1024 * 1024)).toFixed(2)} MB`
}

function baseName(fileName) {
	return fileName.replace(/\.[^.]+$/, '') || 'converted-file'
}

function getFileTypeLabel(file) {
	const extension = file.name.split('.').pop()
	return extension && extension !== file.name ? extension.toUpperCase() : 'FILE'
}

function waitForConversionAnimation(startedAt) {
	if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return Promise.resolve()
	const remaining = CONVERSION_ANIMATION_MS - (performance.now() - startedAt)
	return new Promise((resolve) => window.setTimeout(resolve, Math.max(0, remaining)))
}

function ConverterEnvelope({ label, fileType }) {
	return (
		<div className="converter-envelope-side">
			<span>{label}</span>
			<div className="converter-envelope">
				<svg viewBox="0 0 140 100">
					<path className="converter-envelope-body" d="M8 24 70 68l62-44v62a8 8 0 0 1-8 8H16a8 8 0 0 1-8-8z" />
					<path className="converter-envelope-flap" d="m8 24 62 45 62-45M8 86l43-37m81 37L89 49" />
				</svg>
				<strong>{fileType}</strong>
			</div>
		</div>
	)
}

function isSupportedImage(file) {
	return IMAGE_EXTENSIONS.test(file.name) && (
		!file.type
		|| ['image/jpeg', 'image/png', 'image/webp', 'image/bmp', 'image/svg+xml'].includes(file.type)
	)
}

function createImage(file) {
	return new Promise((resolve, reject) => {
		const url = URL.createObjectURL(file)
		const image = new Image()
		image.onload = () => {
			URL.revokeObjectURL(url)
			resolve(image)
		}
		image.onerror = () => {
			URL.revokeObjectURL(url)
			reject(new Error(`Could not open "${file.name}". Try a different image file.`))
		}
		image.src = url
	})
}

function canvasToBlob(canvas, mimeType, quality) {
	return new Promise((resolve, reject) => {
		canvas.toBlob((blob) => {
			if (blob) resolve(blob)
			else reject(new Error('Your browser could not create the converted image.'))
		}, mimeType, quality)
	})
}

async function loadPdfJs() {
	const pdfjs = await import('pdfjs-dist')
	pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString()
	return pdfjs
}

async function convertImagesToPdf(files) {
	const { PDFDocument } = await import('pdf-lib')
	const pdf = await PDFDocument.create()

	for (const file of files) {
		const image = await createImage(file)
		if (image.naturalWidth * image.naturalHeight > MAX_IMAGE_PIXELS) {
			throw new Error(`"${file.name}" is too large to convert safely in this browser. Choose an image with 25 megapixels or fewer.`)
		}
		const canvas = document.createElement('canvas')
		canvas.width = image.naturalWidth
		canvas.height = image.naturalHeight
		const context = canvas.getContext('2d', { alpha: false })
		if (!context) throw new Error('Your browser could not prepare an image for PDF conversion.')
		context.fillStyle = '#ffffff'
		context.fillRect(0, 0, canvas.width, canvas.height)
		context.drawImage(image, 0, 0)
		const imageBytes = await canvasToBlob(canvas, 'image/png')
			.then((blob) => blob.arrayBuffer())
		const embeddedImage = await pdf.embedPng(imageBytes)
		const page = pdf.addPage([embeddedImage.width, embeddedImage.height])
		page.drawImage(embeddedImage, {
			x: 0,
			y: 0,
			width: embeddedImage.width,
			height: embeddedImage.height,
		})
		canvas.width = 0
		canvas.height = 0
	}

	const bytes = await pdf.save({ useObjectStreams: true })
	return [{
		name: `${baseName(files[0].name)}${files.length > 1 ? '-combined' : ''}.pdf`,
		blob: new Blob([bytes], { type: 'application/pdf' }),
	}]
}

async function convertPdfToImages(file, format, quality) {
	const pdfjs = await loadPdfJs()
	const loadingTask = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) })
	const output = []
	const imageFormat = IMAGE_FORMATS[format]

	try {
		const pdf = await loadingTask.promise
		for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
			const page = await pdf.getPage(pageNumber)
			const baseViewport = page.getViewport({ scale: 1 })
			const scale = Math.min(2, 1800 / Math.max(baseViewport.width, baseViewport.height))
			const viewport = page.getViewport({ scale })
			const canvas = document.createElement('canvas')
			canvas.width = Math.ceil(viewport.width)
			canvas.height = Math.ceil(viewport.height)
			const context = canvas.getContext('2d', { alpha: format !== 'jpg' })
			if (!context) throw new Error(`Your browser could not prepare page ${pageNumber} for conversion.`)
			if (format === 'jpg') {
				context.fillStyle = '#ffffff'
				context.fillRect(0, 0, canvas.width, canvas.height)
			}
			await page.render({ canvasContext: context, viewport }).promise
			const blob = await canvasToBlob(canvas, imageFormat.mime, quality)
			output.push({
				name: `${baseName(file.name)}-page-${String(pageNumber).padStart(3, '0')}.${imageFormat.extension}`,
				blob,
			})
			canvas.width = 0
			canvas.height = 0
			page.cleanup()
		}
	} finally {
		// PDF.js owns destruction on the loading task, not PDFDocumentProxy.
		await loadingTask.destroy()
	}

	return output
}

async function convertImageFormats(files, format, quality) {
	const imageFormat = IMAGE_FORMATS[format]
	const output = []
	for (const file of files) {
		const image = await createImage(file)
		if (image.naturalWidth * image.naturalHeight > MAX_IMAGE_PIXELS) {
			throw new Error(`"${file.name}" is too large to convert safely in this browser. Choose an image with 25 megapixels or fewer.`)
		}
		const canvas = document.createElement('canvas')
		canvas.width = image.naturalWidth
		canvas.height = image.naturalHeight
		const context = canvas.getContext('2d', { alpha: format !== 'jpg' })
		if (!context) throw new Error(`Your browser could not prepare "${file.name}" for conversion.`)
		if (format === 'jpg') {
			context.fillStyle = '#ffffff'
			context.fillRect(0, 0, canvas.width, canvas.height)
		}
		context.drawImage(image, 0, 0)
		output.push({
			name: `${baseName(file.name)}.${imageFormat.extension}`,
			blob: await canvasToBlob(canvas, imageFormat.mime, quality),
		})
		canvas.width = 0
		canvas.height = 0
	}
	return output
}

function FileConverter() {
	const featureAccess = useFeatureAccess('file_converter')
	const fileInputRef = useRef(null)
	const workRestoredRef = useRef(false)
	const outputUrlsRef = useRef([])
	const [mode, setMode] = useState(null)
	const [format, setFormat] = useState('png')
	const [quality, setQuality] = useState(0.85)
	const [files, setFiles] = useState([])
	const [outputs, setOutputs] = useState([])
	const [previousOutputs, setPreviousOutputs] = useState([])
	const [isConverting, setIsConverting] = useState(false)
	const [isDragging, setIsDragging] = useState(false)
	const [notice, setNotice] = useState('')
	const workSnapshotRef = useRef({ mode, format, quality, files, outputs, previousOutputs })

	useEffect(() => {
		workSnapshotRef.current = { mode, format, quality, files, outputs, previousOutputs }
	}, [files, format, mode, outputs, previousOutputs, quality])

	useEffect(() => {
		let current = true
		loadFeatureWork('file-converter').then((saved) => {
			if (!current || !saved) return
			const restoredMode = CONVERSION_MODES.some((item) => item.id === saved.mode) ? saved.mode : null
			setMode(restoredMode)
			setFormat(saved.format || 'png')
			setQuality(saved.quality ?? 0.85)
			setFiles(restoredMode && Array.isArray(saved.files) ? saved.files : [])
			const restoreOutputs = (items) => (Array.isArray(items) ? items : [])
				.filter((item) => item?.blob)
				.map((item) => {
					const url = URL.createObjectURL(item.blob)
					outputUrlsRef.current.push(url)
					return { ...item, url }
				})
			setOutputs(restoreOutputs(saved.outputs))
			setPreviousOutputs(restoreOutputs(saved.previousOutputs))
		}).catch(() => undefined).finally(() => { if (current) workRestoredRef.current = true })
		return () => { current = false }
	}, [])

	useEffect(() => {
		if (!workRestoredRef.current) return
		const timer = window.setTimeout(() => {
			saveFeatureWork('file-converter', {
				mode, format, quality, files,
				outputs: outputs.map(({ name, blob }) => ({ name, blob })),
				previousOutputs: previousOutputs.map(({ name, blob }) => ({ name, blob })),
			}).catch(() => undefined)
		}, 250)
		return () => window.clearTimeout(timer)
	}, [files, format, mode, outputs, previousOutputs, quality])

	useEffect(() => () => {
		if (!workRestoredRef.current) return
		const current = workSnapshotRef.current
		saveFeatureWork('file-converter', {
			mode: current.mode,
			format: current.format,
			quality: current.quality,
			files: current.files,
			outputs: current.outputs.map(({ name, blob }) => ({ name, blob })),
			previousOutputs: current.previousOutputs.map(({ name, blob }) => ({ name, blob })),
		}).catch(() => undefined)
	}, [])

	useEffect(() => () => {
		outputUrlsRef.current.forEach((url) => URL.revokeObjectURL(url))
	}, [])

	function archiveCurrentOutputs() {
		if (!outputs.length) return
		setPreviousOutputs((current) => [...outputs, ...current])
		setOutputs([])
	}

	function addFiles(fileList) {
		if (!mode || isConverting) return
		const selected = Array.from(fileList || [])
		if (!selected.length) return
		const validFiles = selected.filter((file) => {
			const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')
			const isImage = isSupportedImage(file)
			const isDocx = DOCX_EXTENSIONS.test(file.name)
			if (mode === 'pdf-to-images') return file.size > 0 && file.size <= MAX_FILE_SIZE && isPdf
			if (mode === 'docx-to-pdf') return file.size > 0 && file.size <= 25 * 1024 * 1024 && isDocx
			return file.size > 0 && file.size <= MAX_FILE_SIZE && isImage
		})
		const unsupportedCount = selected.length - validFiles.length
		if (validFiles.length) {
			const replacingCompletedWork = outputs.length > 0
			archiveCurrentOutputs()
			setFiles((current) => replacingCompletedWork ? validFiles : [...current, ...validFiles])
		}
		setNotice(unsupportedCount
			? `${unsupportedCount} file${unsupportedCount === 1 ? ' was' : 's were'} skipped. Choose ${mode === 'pdf-to-images' ? 'PDF files up to 100 MB' : mode === 'docx-to-pdf' ? 'DOCX files up to 25 MB' : 'supported image files up to 100 MB'}.`
			: '')
	}

	function chooseMode(nextMode) {
		if (isConverting || mode === nextMode) return
		archiveCurrentOutputs()
		setMode(nextMode)
		setFiles([])
		setNotice('')
	}

	function removeFile(index) {
		archiveCurrentOutputs()
		setFiles((current) => current.filter((_, currentIndex) => currentIndex !== index))
	}

	async function convertFiles() {
		if (!mode || !files.length || isConverting) return
		const animationStartedAt = performance.now()
		setIsConverting(true)
		setNotice('')
		archiveCurrentOutputs()
		try {
			let converted
			if (mode === 'images-to-pdf') {
				converted = await convertImagesToPdf(files)
			} else if (mode === 'pdf-to-images') {
				converted = []
				for (const file of files) {
					converted.push(...await convertPdfToImages(file, format, quality))
				}
			} else if (mode === 'docx-to-pdf') {
				converted = []
				for (const file of files) {
					converted.push({
						name: `${baseName(file.name)}.pdf`,
						blob: await convertDocxToPdf(file),
					})
				}
			} else {
				converted = await convertImageFormats(files, format, quality)
			}
			await waitForConversionAnimation(animationStartedAt)
			const results = converted.map((item) => {
				const url = URL.createObjectURL(item.blob)
				outputUrlsRef.current.push(url)
				return { ...item, url }
			})
			setOutputs(results)
			if (!results.length) setNotice('No output files were created.')
		} catch (error) {
			await waitForConversionAnimation(animationStartedAt)
			setNotice(error.message || 'The files could not be converted. Check the files and try again.')
		} finally {
			setIsConverting(false)
		}
	}

	function handleFileChange(event) {
		addFiles(event.target.files)
		event.target.value = ''
	}

	function handleDrop(event) {
		event.preventDefault()
		setIsDragging(false)
		addFiles(event.dataTransfer.files)
	}

	const activeMode = CONVERSION_MODES.find((item) => item.id === mode)
	const acceptsPdf = mode === 'pdf-to-images'
	const acceptsDocx = mode === 'docx-to-pdf'
	const inputType = files.length
		? [...new Set(files.map(getFileTypeLabel))].join(' / ')
		: 'FILE'
	const outputType = mode === 'images-to-pdf' || mode === 'docx-to-pdf' ? 'PDF' : format.toUpperCase()
	const acceptedTypes = !mode ? '' : acceptsPdf ? 'application/pdf,.pdf' : acceptsDocx
		? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document,.docx'
		: IMAGE_ACCEPT

	return (
		<main className="dashboard-layout file-converter-page">
			<section className="dashboard-content">

				<div className="document-editor-main">
					<div className="document-editor-heading">
						<div>
							<p className="dashboard-eyebrow">PRIVATE, IN-BROWSER PROCESSING</p>
							<h1>File converter</h1>
						</div>
						<span className="compressor-local-status"><span />FILES STAY ON YOUR DEVICE</span>
					</div>

					<div className="converter-workspace-layout">
						<aside className="converter-mode-sidebar">
							<p className="converter-mode-heading">Conversion options</p>
							<div className="converter-mode-list" role="tablist" aria-label="Choose a conversion">
								{CONVERSION_MODES.map((item) => (
									<button
										className={`converter-mode${mode === item.id ? ' is-active' : ''}`}
										id={`converter-tab-${item.id}`}
										type="button"
										role="tab"
										aria-selected={mode === item.id}
										aria-controls="converter-workspace-content"
										key={item.id}
										onClick={() => chooseMode(item.id)}
										disabled={isConverting}
									>
										<strong>{item.label}</strong>
										<span>{item.description}</span>
									</button>
								))}
							</div>
						</aside>

						<div
							className="converter-main-column"
							id="converter-workspace-content"
							role="tabpanel"
							aria-labelledby={mode ? `converter-tab-${mode}` : undefined}
							aria-label={activeMode?.label || 'Choose a conversion'}
						>
							<section className="compressor-panel" aria-label={activeMode?.label || 'Choose a conversion'}>
								<div
									className={`compressor-dropzone${isDragging ? ' is-dragging' : ''}${isConverting ? ' is-converting' : ''}`}
									onDragEnter={(event) => { event.preventDefault(); if (mode && !isConverting) setIsDragging(true) }}
									onDragOver={(event) => event.preventDefault()}
									onDragLeave={(event) => {
										if (!event.currentTarget.contains(event.relatedTarget)) setIsDragging(false)
									}}
									onDrop={handleDrop}
								>
									<input
										ref={fileInputRef}
										className="editor-file-input"
										type="file"
										accept={acceptedTypes}
										multiple
										onChange={handleFileChange}
										disabled={isConverting || !mode}
										aria-label={activeMode ? `Choose files for ${activeMode.label.toLowerCase()}` : 'Choose a conversion option first'}
									/>
									{isConverting ? (
										<div className="converter-processing-state" role="status" aria-live="polite">
											<div className="converter-envelope-animation" aria-hidden="true">
												<ConverterEnvelope label="Original file" fileType={inputType} />
												<ConverterEnvelope label="Converted file" fileType={outputType} />
												<div className="converter-moving-document">
													<span className="converter-moving-document-source">{inputType}</span>
													<span className="converter-moving-document-output">{outputType}</span>
												</div>
											</div>
											<h2>Converting your files…</h2>
											<p>{inputType} files are moving to {outputType}.</p>
										</div>
									) : outputs.length > 0 ? (
										<div className="converter-ready-state" role="status" aria-live="polite">
											<span className="compressor-ready-icon" aria-hidden="true">
												<svg viewBox="0 0 32 32"><path d="m7 16 6 6L25 9" /></svg>
											</span>
											<h2>{outputs.length === 1 ? 'Your file is ready to download' : 'Your files are ready to download'}</h2>
											<p>Use the download button to save your converted {outputs.length === 1 ? 'file' : 'files'}.</p>
											<ul className="converter-ready-files">
												{outputs.map((output, index) => (
													<li className="compressor-file-row" key={`${output.name}-${index}`}>
														<span className={`compressor-file-type ${output.name.endsWith('.pdf') ? 'pdf' : 'image'}`} aria-hidden="true">
															{output.name.split('.').pop()?.toUpperCase()}
														</span>
														<div className="compressor-file-info">
															<strong title={output.name}>{output.name}</strong>
															<span>{formatFileSize(output.blob.size)}</span>
														</div>
														{featureAccess.allowed
															? <a className="editor-download-link compressor-download" href={output.url} download={output.name}>Download</a>
															: <button className="editor-download-link compressor-download" type="button" disabled>Locked</button>}
													</li>
												))}
											</ul>
											<FeatureAccessNotice access={featureAccess} featureName="file converter downloads" />
											<button className="editor-open-button converter-add-files" type="button" onClick={() => fileInputRef.current?.click()}>
												Convert another file
											</button>
										</div>
									) : files.length > 0 ? (
										<div className="converter-selected-state">
											<span className="compressor-upload-icon" aria-hidden="true">
												<svg viewBox="0 0 32 32"><path d="M16 21V5m0 0-6 6m6-6 6 6M6 19v7h20v-7" /></svg>
											</span>
											<h2>{files.length === 1 ? 'File selected' : `${files.length} files selected`}</h2>
											<p>{activeMode?.description}. Choose the output options, then convert.</p>
											<div className="converter-selected-files">
												<ul className="compressor-file-list">
													{files.map((file, index) => (
														<li className="compressor-file-row" key={`${file.name}-${file.lastModified}-${index}`}>
															<span className={`compressor-file-type ${acceptsPdf ? 'pdf' : 'image'}`} aria-hidden="true">
																{acceptsPdf ? 'PDF' : acceptsDocx ? 'DOCX' : 'IMG'}
															</span>
															<div className="compressor-file-info">
																<strong title={file.name}>{file.name}</strong>
																<span>{formatFileSize(file.size)}</span>
															</div>
															<button
																className="compressor-remove-button"
																type="button"
																onClick={() => removeFile(index)}
																disabled={isConverting}
																aria-label={`Remove ${file.name}`}
															>
																×
															</button>
														</li>
													))}
												</ul>
											</div>
											{mode !== 'images-to-pdf' && mode !== 'docx-to-pdf' && (
												<div className="converter-options">
													<label>
														Output format
														<select value={format} onChange={(event) => setFormat(event.target.value)} disabled={isConverting}>
															{Object.keys(IMAGE_FORMATS).map((value) => (
																<option value={value} key={value}>{value.toUpperCase()}</option>
															))}
														</select>
													</label>
													{format !== 'png' && (
														<label className="converter-quality">
															Image quality <strong>{Math.round(quality * 100)}%</strong>
															<input
																type="range"
																min="40"
																max="100"
																value={Math.round(quality * 100)}
																onChange={(event) => setQuality(Number(event.target.value) / 100)}
																disabled={isConverting}
															/>
														</label>
													)}
												</div>
											)}
											<div className="compressor-actions">
												<button className="editor-open-button editor-save-button" type="button" onClick={convertFiles} disabled={isConverting || !files.length}>
													Convert files
												</button>
												<button className="editor-open-button converter-add-files" type="button" onClick={() => fileInputRef.current?.click()}>
													Add more files
												</button>
												<button className="compressor-clear-button" type="button" onClick={() => { setFiles([]); setNotice('') }} disabled={isConverting}>
													Clear all
												</button>
											</div>
										</div>
									) : (
										<>
											<span className="compressor-upload-icon" aria-hidden="true">
												<svg viewBox="0 0 32 32"><path d="M16 21V5m0 0-6 6m6-6 6 6M6 19v7h20v-7" /></svg>
											</span>
											<h2>{!activeMode ? 'Choose a conversion option' : acceptsPdf ? 'Drop your PDF files here' : acceptsDocx ? 'Drop your DOCX files here' : 'Drop your images here'}</h2>
											<p>{activeMode ? `${activeMode.description}. Files are processed locally in this browser.` : 'Select an option on the left to get started.'}</p>
											<button className="editor-open-button" type="button" onClick={() => fileInputRef.current?.click()} disabled={isConverting || !mode}>
												Choose files
											</button>
											{activeMode && <span className="compressor-supported-types">{acceptsPdf ? 'PDF · MAXIMUM 100 MB EACH' : acceptsDocx ? 'DOCX · MAXIMUM 25 MB EACH' : 'JPG · PNG · WEBP · BMP · SVG · MAXIMUM 100 MB EACH'}</span>}
										</>
									)}
								</div>
							</section>
							{notice && <p className="compressor-notice" role="status">{notice}</p>}

							<section className="converter-results" aria-live="polite" aria-label="Earlier converted files">
								<div className="compressor-list-heading">
									<div>
										<h2>Earlier converted files <span>({previousOutputs.length})</span></h2>
										<p>Previous conversions stay available here while you work on a new file.</p>
									</div>
								</div>
								{previousOutputs.length > 0 ? (
									<>
										<FeatureAccessNotice access={featureAccess} featureName="file converter downloads" />
										<ul className="compressor-file-list">
											{previousOutputs.map((output, index) => (
												<li className="compressor-file-row" key={`${output.name}-${index}`}>
													<span className={`compressor-file-type ${output.name.endsWith('.pdf') ? 'pdf' : 'image'}`} aria-hidden="true">
														{output.name.split('.').pop()?.toUpperCase()}
													</span>
													<div className="compressor-file-info">
														<strong title={output.name}>{output.name}</strong>
														<span>{formatFileSize(output.blob.size)}</span>
													</div>
													{featureAccess.allowed
														? <a className="editor-download-link compressor-download" href={output.url} download={output.name}>Download</a>
														: <button className="editor-download-link compressor-download" type="button" disabled>Locked</button>}
												</li>
											))}
										</ul>
									</>
								) : (
									<p className="converter-history-empty">Previously converted files will appear here.</p>
								)}
							</section>
						</div>
					</div>

					<p className="compressor-privacy-note">Your files are not uploaded. DOCX conversion preserves page appearance as images, not editable/searchable text. Image-to-PDF combines selected images into one PDF; PDF-to-image creates a separate image download for each page.</p>
				</div>
			</section>
		</main>
	)
}

export default FileConverter
