import Anthropic from '@anthropic-ai/sdk';

export function httpStatusOf(error: unknown): number | undefined {
  if (error instanceof Anthropic.APIError) return error.status;
  if (error && typeof error === 'object') {
    const nested = (error as { errors?: unknown }).errors;
    const candidates = [...(Array.isArray(error) ? error : [error]), ...(Array.isArray(nested) ? nested : [nested]), (error as { cause?: unknown }).cause];
    for (const candidate of candidates) {
      if (candidate && typeof candidate === 'object' && typeof (candidate as { status?: unknown }).status === 'number') return (candidate as { status: number }).status;
    }
  }
  return undefined;
}

/** The HTTP status of a failed MCP call: the SDK's StreamableHTTPError keeps it in `code`. A JSON-RPC error code (negative) is not one. */
export function mcpStatusOf(error: unknown): number | undefined {
  const code = error && typeof error === 'object' ? (error as { code?: unknown }).code : undefined;
  return typeof code === 'number' && code >= 100 && code < 600 ? code : undefined;
}
