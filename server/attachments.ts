import { recordId, type Attachment } from "../shared/contracts.ts";

export interface RawAttachment {
  id: string;
  filename: string;
  content_type: string;
  size_bytes: number;
  width?: number | null;
  height?: number | null;
  url?: string;
  download_url?: string;
  markdown_url?: string;
}

export function messageFiles(records: RawAttachment[] | null | undefined, text: string): { files?: Attachment[] } {
  if (!records?.length) return {};
  const files: Attachment[] = [];
  for (const file of records) {
    if (!recordId.safeParse(file?.id).success) continue;
    const aliases = [file.url, file.download_url, file.markdown_url].filter((url): url is string =>
      !!url && url !== `/api/attachments/${file.id}/download` && text.includes(url));
    files.push({
      id: file.id, name: file.filename || file.id, contentType: file.content_type ?? "", size: file.size_bytes ?? 0,
      ...(file.width && file.height ? { width: file.width, height: file.height } : {}),
      ...(aliases.length ? { aliases } : {}),
    });
  }
  return { files };
}
