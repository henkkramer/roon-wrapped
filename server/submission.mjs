export class SubmissionError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export async function submission(req, header, limit, headerName = "x-wrapped") {
  // Custom header, JSON and same-origin fetch. There is deliberately no CORS opt-in.
  const origin = req.headers.origin;
  let same = true;
  if (origin) {
    try {
      const url = new URL(origin);
      same =
        ["http:", "https:"].includes(url.protocol) &&
        url.host === req.headers.host;
    } catch {
      same = false;
    }
  }
  if (
    !same ||
    (req.headers["sec-fetch-site"] &&
      req.headers["sec-fetch-site"] !== "same-origin") ||
    req.headers[headerName] !== header ||
    req.headers["content-type"]?.split(";")[0] !== "application/json"
  )
    throw new SubmissionError(403, "Use the dashboard on this host.");
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new SubmissionError(413, "Submission too large.");
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString());
  } catch {
    throw new SubmissionError(400, "Invalid submission.");
  }
}
