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
