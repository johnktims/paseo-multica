import { crc32, deflateSync } from "node:zlib";

const width = 300;
const height = 140;
function uint(n) {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32BE(n);
  return bytes;
}

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data]);
  return Buffer.concat([uint(data.length), body, uint(crc32(body))]);
}

// A little chart with a grid and two series, generated without image dependencies.
function chart(second) {
  const pixels = [];
  for (let y = 0; y < height; y++) {
    pixels.push(0);
    for (let x = 0; x < width; x++) {
      const step = Math.floor(x / 25);
      const value = 15 + (step * 17 + (second ? 45 : 0)) % 95;
      const bar = x % 25 > 4 && y > height - value - 10 && y < height - 10;
      pixels.push(...(bar ? step % 2 ? [69, 197, 176] : [112, 149, 255] : y % 25 ? [24, 35, 62] : [48, 62, 91]));
    }
  }
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", Buffer.concat([uint(width), uint(height), Buffer.from([8, 2, 0, 0, 0])])),
    chunk("IDAT", deflateSync(Buffer.from(pixels))), chunk("IEND", Buffer.alloc(0))]);
}

const names = ["overview", "volumes", "latency", "before", "after", "report", "recover", "large", "weekly", "daily"];
export function download(slug, id) {
  if (slug === "ops" ? id !== "routing" : !names.includes(id)) return null;
  // Exercise the full binary RPC limit without encoding a large image on the client.
  if (id === "report") {
    const pdf = Buffer.alloc(10 * 1024 * 1024, 32);
    pdf.write("%PDF-1.4\n");
    pdf.write("%%EOF", pdf.length - 5);
    return pdf;
  }
  if (id === "large") return Buffer.alloc(11 * 1024 * 1024);
  return chart(["daily", "after", "latency"].includes(id));
}

export function seedAttachments(state, ops) {
  const slug = ops ? "ops" : "lumen";
  const issue = state.issues.find(item => item.number === (ops ? 1 : 18));
  const path = id => `/api/attachments/${id}/download`;
  const ref = id => `![${id}.png](${path(id)})`;
  function bind(message, ...ids) {
    message.attachments = ids.map(id => ({
      id, filename: id === "report" ? "report.pdf" : id + ".png",
      content_type: id === "report" ? "application/pdf" : "image/png",
      size_bytes: id === "large" ? 11 * 1024 * 1024 : download(slug, id).length,
      width: id === "report" ? null : width, height: id === "report" ? null : height,
      issue_id: message.issue_id ?? null, comment_id: message.issue_id ? message.id : null,
      chat_session_id: message.chat_session_id ?? null, chat_message_id: message.chat_session_id ? message.id : null,
      url: path(id), download_url: path(id), markdown_url: path(id),
    }));
  }
  if (ops) {
    bind(state.comments.find(c => c.issue_id === issue.id), "routing");
    return;
  }
  issue.description = "Dashboard overview\n\n" + ref("overview");
  const template = state.comments.find(c => c.issue_id === issue.id);
  function add(content, ...files) {
    const created_at = new Date(Date.parse(issue.updated_at) + 3600000 + state.comments.length * 1000).toISOString();
    const comment = { ...template, id: "sample-" + state.comments.length, content, created_at, updated_at: created_at };
    bind(comment, ...files);
    state.comments.push(comment);
  }
  add("Comparison", "before", "after", "report");
  add("The original export", "large");
  add("Retry this chart", "recover");
  add("See /tmp/dashboard.png\n\n![shot](/tmp/dashboard.png)");
  add("Hourly latency\n\n" + ref("latency"), "latency");
  add("Request volumes", "volumes");
  const replies = state.chatMessages.filter(m => m.role === "assistant");
  bind(replies[0], "weekly");
  bind(replies[1], "daily");
  replies[1].content += "\n\n" + ref("daily");
}
