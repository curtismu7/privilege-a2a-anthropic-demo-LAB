// SSE parts are text, not HTML. An event boundary is not a paragraph boundary:
// preserve the producer's text byte-for-byte, however a transport fragments it.
export const appendStreamText = (current, chunk) => `${current == null ? "" : String(current)}${String(chunk || "")}`;
