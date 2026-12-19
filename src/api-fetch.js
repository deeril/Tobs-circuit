const RETRYABLE_STATUSES = new Set([429, 502, 503, 504]);

function wait(milliseconds) {
  return new Promise(resolve => setTimeout(resolve, milliseconds));
}

export async function fetchWithRetry(url, options = {}, {
  retries = 2,
  timeoutMs = 25_000
} = {}) {
  const method = String(options.method || 'GET').toUpperCase();
  const retryEnabled = ['GET', 'HEAD'].includes(method) && retries > 0;
  let attempt = 0;

  while (true) {
    const controller = new AbortController();
    const externalSignal = options.signal;
    const abortFromExternalSignal = () => controller.abort(externalSignal?.reason);
    if (externalSignal?.aborted) {
      controller.abort(externalSignal.reason);
    } else {
      externalSignal?.addEventListener('abort', abortFromExternalSignal, { once: true });
    }

    const timeoutId = setTimeout(() => {
      controller.abort(new DOMException('The network request timed out.', 'TimeoutError'));
    }, timeoutMs);

    try {
      const response = await fetch(url, {
        ...options,
        signal: controller.signal
      });
      if (retryEnabled
        && attempt < retries
        && RETRYABLE_STATUSES.has(response.status)) {
        attempt += 1;
        await wait(500 * attempt);
        continue;
      }
      return response;
    } catch (error) {
      if (externalSignal?.aborted) throw error;
      if (attempt < retries && retryEnabled) {
        attempt += 1;
        await wait(500 * attempt);
        continue;
      }
      throw error;
    } finally {
      clearTimeout(timeoutId);
      externalSignal?.removeEventListener('abort', abortFromExternalSignal);
    }
  }
}
