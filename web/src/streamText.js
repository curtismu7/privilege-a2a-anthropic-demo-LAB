// SSE parts are text, not HTML. Keep streamed sections separate; the lab stylesheet preserves the reply's paragraphs and lists.
export const appendStreamText = (current, chunk) => {
  const next = String(chunk || "");
  if (!current) return next;
  if (!next) return String(current);
  return `${current}\n\n${next}`;
};
