export const fileTools = ['Read', 'Edit', 'Write', 'NotebookEdit']

export const PICTURE_START_BYTES = 12

export function pictureType(data: Uint8Array) {
  const start = String.fromCharCode(...data.subarray(0, PICTURE_START_BYTES))
  if (start.startsWith('\x89PNG\r\n\x1a\n')) return 'image/png'
  if (start.startsWith('\xff\xd8\xff')) return 'image/jpeg'
  if (/^GIF8[79]a/.test(start)) return 'image/gif'
  if (/^RIFF.{4}WEBP/s.test(start)) return 'image/webp'
}
