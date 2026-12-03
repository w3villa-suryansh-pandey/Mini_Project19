import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { FeatureAccessNotice, useFeatureAccess } from '../../utils/featureAccess.jsx'
import { loadFeatureWork, saveFeatureWork } from '../../utils/featureWork.js'


const ACCEPTED_FILE_TYPES = '.jpg,.jpeg,.png,.webp,.bmp,.pdf'
const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/bmp'])
const COMPRESSION_ANIMATION_MS = 1500

function formatFileSize(size) {
	if (size < 1024) return `${size} B`
	if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`
	return `${(size / (1024 * 1024)).toFixed(2)} MB`
}

function getFileKind(file) {
	const extension = file.name.split('.').pop()?.toLowerCase()
	if (file.type === 'application/pdf' || extension === 'pdf') return 'pdf'
	if (IMAGE_TYPES.has(file.type) || ['jpg', 'jpeg', 'png', 'webp', 'bmp'].includes(extension)) return 'image'
	return null
}

function createImageBlob(file, quality) {
	return new Promise((resolve, reject) => {
		const imageUrl = URL.createObjectURL(file)
		const image = new Image()
		image.onload = () => {
			URL.revokeObjectURL(imageUrl)
			const canvas = document.createElement('canvas')
			canvas.width = image.naturalWidth
			canvas.height = image.naturalHeight
			const context = canvas.getContext('2d')
			if (!context) {
				reject(new Error('Your browser could not prepare this image for compression.'))
				return
			}
			context.drawImage(image, 0, 0)
			canvas.toBlob((blob) => {
				if (blob) resolve(blob)
				else reject(new Error('Your browser could not compress this image.'))
			}, 'image/webp', quality)
		}
		image.onerror = () => {
			URL.revokeObjectURL(imageUrl)
			reject(new Error('This image could not be opened. Try a different image file.'))
		}
		image.src = imageUrl
	})
}

async function compressFile(file, quality) {
	if (getFileKind(file) === 'image') {
		const blob = await createImageBlob(file, quality)
		const baseName = file.name.replace(/\.[^.]+$/, '')
		return { blob, name: `${baseName}.webp` }
	}

	const { PDFDocument } = await import('pdf-lib')
	const pdf = await PDFDocument.load(await file.arrayBuffer())
	const bytes = await pdf.save({ useObjectStreams: true })
	return { blob: new Blob([bytes], { type: 'application/pdf' }), name: file.name }
}

function getSizeSummary(originalSize, compressedSize) {
	const difference = originalSize - compressedSize
	if (difference > 0) {
		return `Reduced by ${formatFileSize(difference)} (${Math.round((difference / originalSize) * 100)}%).`
	}
	if (difference < 0) {
		return `The result is ${formatFileSize(-difference)} larger. Try a lower image quality or keep the original.`
	}
	return 'The result is the same size as the original.'
}

function waitForCompressionAnimation(startedAt) {
	const remaining = COMPRESSION_ANIMATION_MS - (performance.now() - startedAt)
	return new Promise((resolve) => window.setTimeout(resolve, Math.max(0, remaining)))
}

function FileCompressor() {
	const location = useLocation()
	const navigate = useNavigate()
	const featureAccess = useFeatureAccess('file_compressor')
	const dashboardFileConsumedRef = useRef(false)
	const fileInputRef = useRef(null)
	const workRestoredRef = useRef(false)
	const downloadUrlsRef = useRef(new Map())
	const [files, setFiles] = useState([])
	const [quality, setQuality] = useState(0.75)
	const [isCompressing, setIsCompressing] = useState(false)
	const [isDragging, setIsDragging] = useState(false)
	const [notice, setNotice] = useState('')
	const workSnapshotRef = useRef({ files, quality })

	useEffect(() => {
		workSnapshotRef.current = { files, quality }
	}, [files, quality])

	useEffect(() => {
		let current = true
		loadFeatureWork('file-compressor').then((saved) => {
			if (!current || !saved) return
			setQuality(saved.quality ?? 0.75)
			const restoredFiles = (saved.files || []).filter((item) => item?.file).map((item) => {
				if (item.result?.blob) {
					const downloadUrl = URL.createObjectURL(item.result.blob)
					downloadUrlsRef.current.set(item.id, downloadUrl)
					return { ...item, status: 'done', result: { ...item.result, downloadUrl } }
				}
				return { ...item, status: 'ready', result: null }
			})
			setFiles(restoredFiles)
		}).catch(() => undefined).finally(() => { if (current) workRestoredRef.current = true })
		return () => { current = false }
	}, [])

	useEffect(() => {
		if (!workRestoredRef.current) return
		const timer = window.setTimeout(() => {
			saveFeatureWork('file-compressor', {
				quality,
				files: files.map(({ id, file, status, result, error }) => ({
					id, file, status, error,
					result: result?.blob ? { blob: result.blob, name: result.name } : null,
				})),
			}).catch(() => undefined)
		}, 250)
		return () => window.clearTimeout(timer)
	}, [files, quality])

	useEffect(() => () => {
		if (!workRestoredRef.current) return
		const { files: currentFiles, quality: currentQuality } = workSnapshotRef.current
		saveFeatureWork('file-compressor', {
			quality: currentQuality,
			files: currentFiles.map(({ id, file, status, result, error }) => ({
				id, file, status, error,
				result: result?.blob ? { blob: result.blob, name: result.name } : null,
			})),
		}).catch(() => undefined)
	}, [])

	useEffect(() => () => {
		downloadUrlsRef.current.forEach((url) => URL.revokeObjectURL(url))
		downloadUrlsRef.current.clear()
	}, [])

	function addFiles(fileList) {
		const selected = Array.from(fileList || [])
		if (!selected.length) return
		const validFiles = selected.filter((file) => getFileKind(file))
		const rejectedCount = selected.length - validFiles.length
		const newRecords = validFiles.map((file) => ({
			id: `${Date.now()}-${Math.random()}`,
			file,
			status: 'ready',
			result: null,
			error: '',
		}))
		setFiles((current) => [...current, ...newRecords])
		setNotice(rejectedCount
			? `${rejectedCount} unsupported file${rejectedCount === 1 ? ' was' : 's were'} skipped. Choose an image or PDF.`
			: '')
	}

	function removeFile(id) {
		const previousUrl = downloadUrlsRef.current.get(id)
		if (previousUrl) URL.revokeObjectURL(previousUrl)
		downloadUrlsRef.current.delete(id)
		setFiles((current) => current.filter((item) => item.id !== id))
	}

	function clearFiles() {
		downloadUrlsRef.current.forEach((url) => URL.revokeObjectURL(url))
		downloadUrlsRef.current.clear()
		setFiles([])
		setNotice('')
	}

	async function compressFiles() {
		if (isCompressing) return
		setIsCompressing(true)
		setNotice('')
		const pendingFiles = files.some((item) => item.status !== 'done' || !item.result)
			? files.filter((item) => item.status !== 'done' || !item.result)
			: files

		for (const item of pendingFiles) {
			const animationStartedAt = performance.now()
			setFiles((current) => current.map((record) => (
				record.id === item.id ? { ...record, status: 'compressing', error: '' } : record
			)))
			try {
				const compressed = await compressFile(item.file, quality)
				await waitForCompressionAnimation(animationStartedAt)
				const previousUrl = downloadUrlsRef.current.get(item.id)
				if (previousUrl) URL.revokeObjectURL(previousUrl)
				const downloadUrl = URL.createObjectURL(compressed.blob)
				downloadUrlsRef.current.set(item.id, downloadUrl)
				setFiles((current) => current.map((record) => (
					record.id === item.id
						? { ...record, status: 'done', result: { ...compressed, downloadUrl }, error: '' }
						: record
				)))
			} catch (error) {
				await waitForCompressionAnimation(animationStartedAt)
				setFiles((current) => current.map((record) => (
					record.id === item.id
						? { ...record, status: 'error', error: error.message || 'This file could not be compressed.' }
						: record
				)))
			}
		}
		setIsCompressing(false)
	}

	function handleFileInput(event) {
		addFiles(event.target.files)
		event.target.value = ''
	}

	useEffect(() => {
		const dashboardFile = location.state?.dashboardFile
		if (!dashboardFile || dashboardFileConsumedRef.current) return
		dashboardFileConsumedRef.current = true
		addFiles([dashboardFile])
		navigate(location.pathname, { replace: true, state: null })
	}, [location.pathname, location.state, navigate])

	function handleDrop(event) {
		event.preventDefault()
		setIsDragging(false)
		if (isCompressing) return
		addFiles(event.dataTransfer.files)
	}

	const activeCompression = files.find((item) => item.status === 'compressing')
		?? (isCompressing ? files.find((item) => item.status === 'ready') : null)
	const readyFiles = files.filter((item) => item.status === 'done' && item.result)
	const selectedFiles = files.filter((item) => item.status !== 'done' || !item.result)

	function renderQualityControl() {
		return (
			<label className="compressor-quality">
				<span>Image quality <strong>{Math.round(quality * 100)}%</strong></span>
				<input
					type="range"
					min="35"
					max="95"
					value={Math.round(quality * 100)}
					onChange={(event) => setQuality(Number(event.target.value) / 100)}
					disabled={isCompressing}
				/>
				<span className="compressor-quality-hint">Lower quality usually means a smaller image. PDF files are optimized without changing page content.</span>
			</label>
		)
	}

	function renderDropActions(compressLabel) {
		return (
			<div className="compressor-drop-actions">
				<button className="editor-open-button editor-save-button" type="button" onClick={compressFiles} disabled={isCompressing}>
					{compressLabel}
				</button>
				<button className="editor-open-button compressor-add-more" type="button" onClick={() => fileInputRef.current?.click()}>
					Add more files
				</button>
			</div>
		)
	}

	return (
		<main className="dashboard-layout file-compressor-page">
			<section className="dashboard-content">

				<div className="document-editor-main">
					<div className="document-editor-heading">
						<div>
							<p className="dashboard-eyebrow">PRIVATE, IN-BROWSER PROCESSING</p>
							<h1>Compress files</h1>
						</div>
						<span className="compressor-local-status"><span />FILES STAY ON YOUR DEVICE</span>
					</div>

					<section className="compressor-panel" aria-label="File compression workspace">
						<div
							className={`compressor-dropzone${isDragging ? ' is-dragging' : ''}${isCompressing ? ' is-compressing' : ''}`}
							onDragEnter={(event) => { event.preventDefault(); if (!isCompressing) setIsDragging(true) }}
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
								accept={ACCEPTED_FILE_TYPES}
								multiple
								onChange={handleFileInput}
								disabled={isCompressing}
								aria-label="Choose image or PDF files"
							/>
							{activeCompression ? (
								<div className="compressor-processing-display" role="status" aria-live="polite">
									<span className="compressor-processing-animation compressor-processing-animation--large" aria-hidden="true">
										<span className={`compressor-process-file ${getFileKind(activeCompression.file)}`}>
											<span>{getFileKind(activeCompression.file) === 'pdf' ? 'PDF' : 'IMG'}</span>
										</span>
										<svg className="compressor-process-hammer" viewBox="0 0 36 36">
											<path d="m7 6 13-2 7 6-7 9-7-3-6 2-3-4 5-7zM18 16l12 13" />
										</svg>
										<span className="compressor-process-impact" />
									</span>
									<h2>Compressing {activeCompression.file.name}</h2>
									<p className="compressor-processing-copy">
										Reducing {formatFileSize(activeCompression.file.size)} on your device…
									</p>
								</div>
							) : readyFiles.length > 0 && selectedFiles.length === 0 ? (
								<div className="compressor-ready-display" role="status" aria-live="polite">
									<span className="compressor-ready-icon" aria-hidden="true">
										<svg viewBox="0 0 32 32"><path d="m7 16 6 6L25 9" /></svg>
									</span>
									<h2>{readyFiles.length === 1 ? 'Your file is ready to download' : 'Your files are ready to download'}</h2>
									<p>Download your compressed {readyFiles.length === 1 ? 'file' : 'files'} in the box below.</p>
									{renderQualityControl()}
									{renderDropActions('Compress again')}
								</div>
							) : selectedFiles.length > 0 ? (
								<div className="compressor-selected-display" aria-live="polite">
									<span className="compressor-upload-icon" aria-hidden="true">
										<svg viewBox="0 0 32 32"><path d="M16 21V5m0 0-6 6m6-6 6 6M6 19v7h20v-7" /></svg>
									</span>
									<h2>{selectedFiles.length === 1 ? 'File selected' : `${selectedFiles.length} files selected`}</h2>
									<ul className="compressor-selected-files">
										{selectedFiles.map((item) => (
											<li key={item.id}>
												<span className={`compressor-file-type ${getFileKind(item.file)}`} aria-hidden="true">
													{getFileKind(item.file) === 'pdf' ? 'PDF' : 'IMG'}
												</span>
												<div>
													<strong title={item.file.name}>{item.file.name}</strong>
													<span>{formatFileSize(item.file.size)}</span>
													{item.error && <span className="compressor-error">{item.error}</span>}
												</div>
												<button
													className="compressor-remove-button"
													type="button"
													onClick={() => removeFile(item.id)}
													disabled={isCompressing}
													aria-label={`Remove ${item.file.name}`}
												>
													×
												</button>
											</li>
										))}
									</ul>
									{renderQualityControl()}
									{renderDropActions(selectedFiles.some((item) => item.status === 'error') ? 'Try compression again' : 'Compress files')}
								</div>
							) : (
								<>
									<span className="compressor-upload-icon" aria-hidden="true">
										<svg viewBox="0 0 32 32"><path d="M16 21V5m0 0-6 6m6-6 6 6M6 19v7h20v-7" /></svg>
									</span>
									<h2>Drop your files here</h2>
									<p>Images and PDF documents are compressed locally in your browser.</p>
									<button
										className="editor-open-button"
										type="button"
										onClick={() => fileInputRef.current?.click()}
										disabled={isCompressing}
									>
										Choose files
									</button>
									<span className="compressor-supported-types">JPG, PNG, WEBP, BMP, PDF</span>
								</>
							)}
						</div>
					</section>

					<section className="compressor-results-panel" aria-label="Compressed files">
						<div className="compressor-list-heading">
							<div>
								<h2>Compressed files <span>({readyFiles.length})</span></h2>
								<p>{readyFiles.length ? 'Download or remove your compressed files.' : 'Your compressed files will appear here.'}</p>
							</div>
							{files.length > 0 && (
								<button className="compressor-clear-button" type="button" onClick={clearFiles} disabled={isCompressing}>
									Clear all
								</button>
							)}
						</div>
						{readyFiles.length > 0 ? (
							<ul className="compressor-file-list">
								{readyFiles.map((item) => (
									<li className="compressor-file-row" key={item.id}>
										<span className={`compressor-file-type ${getFileKind(item.file)}`} aria-hidden="true">
											{getFileKind(item.file) === 'pdf' ? 'PDF' : 'IMG'}
										</span>
										<div className="compressor-file-info">
											<strong title={item.result.name}>{item.result.name}</strong>
											<span>{formatFileSize(item.file.size)} → {formatFileSize(item.result.blob.size)}</span>
											<span className={item.result.blob.size < item.file.size ? 'compressor-savings' : 'compressor-no-savings'}>
												{getSizeSummary(item.file.size, item.result.blob.size)}
											</span>
										</div>
										{featureAccess.allowed
											? <a className="editor-download-link compressor-download" href={item.result.downloadUrl} download={item.result.name}>Download</a>
											: <button className="editor-download-link compressor-download" type="button" disabled>Locked</button>}
										<button
											className="compressor-remove-button"
											type="button"
											onClick={() => removeFile(item.id)}
											disabled={isCompressing}
											aria-label={`Remove ${item.result.name}`}
										>
											×
										</button>
									</li>
								))}
							</ul>
						) : (
							<p className="compressor-results-empty">No compressed files yet. Add a file above and compress it to see the result here.</p>
						)}
					</section>
					<p className="compressor-notice" aria-live="polite">{notice}</p>
					<FeatureAccessNotice access={featureAccess} featureName="file compressor downloads" />
					<p className="compressor-privacy-note">Your files are processed on this device and are not uploaded to a server. PDF compression depends on the contents of the original file.</p>
				</div>
			</section>
		</main>
	)
}

export default FileCompressor
