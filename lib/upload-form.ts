export async function readUploadForm(request: Request, contentType: string, limit: number) {
  const reader = request.body?.getReader();
  if (!reader) return { error: 'invalid' } as const;
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (let part = await reader.read(); !part.done; part = await reader.read()) {
      length += part.value.byteLength;
      if (length > limit) {
        void reader.cancel().catch(() => undefined);
        return { error: 'size' } as const;
      }
      chunks.push(part.value);
    }
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    const form = await new Response(bytes, { headers: { 'Content-Type': contentType } }).formData();
    return { form };
  } catch {
    return { error: 'invalid' } as const;
  } finally {
    reader.releaseLock();
  }
}
