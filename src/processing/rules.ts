export type Severity = 'critical' | 'high' | 'medium' | 'low';

/** Index = rank. */
export const SEVERITY_ORDER: Severity[] = ['low', 'medium', 'high', 'critical'];

/** Client override: beats every rule except a fatal crash. Other values are ignored. */
export const SEVERITY_TAG = 'severity';

export const OUTCOME_SEVERITY: Record<string, Severity> = {
  error_screen: 'high',
  recovered: 'medium',
};

export const LOW_LEVELS = ['warning', 'info', 'debug', 'log'];

/**
 * Handled network errors → low. A rule matches when ALL its fields match:
 *   type    — exception type or "module.type" (aiohttp.client_exceptions.ClientConnectorError)
 *   message — exception value or message
 */
export interface NetworkRule {
  platform: string;
  type?: RegExp;
  message?: RegExp;
}

export const NETWORK_ERROR_RULES: NetworkRule[] = [
  // Dart / Flutter
  { platform: 'dart', type: /^(SocketException|TimeoutException|HandshakeException|ClientException|HttpException|TlsException)$/ },
  { platform: 'dart', type: /^DioException$|^DioError$/, message: /connection|timeout|socket|network/i },

  // Swift / Objective-C: sentry-cocoa puts the NSError domain in type or value
  { platform: 'swift', type: /NSURLErrorDomain|^URLError$/ },
  { platform: 'swift', message: /NSURLErrorDomain/ },

  // JavaScript
  { platform: 'js', type: /^TypeError$/, message: /^(Failed to fetch|NetworkError when attempting to fetch resource|Load failed|Network request failed)/i },
  { platform: 'js', type: /^(NetworkError|AbortError|TimeoutError)$/ },
  { platform: 'js', type: /^AxiosError$/, message: /Network Error|timeout/i },
  { platform: 'js', message: /^(AbortError|NetworkError)\b/ },

  // Python
  { platform: 'python', type: /(^|\.)(ConnectionError|ConnectionResetError|ConnectionRefusedError|ConnectionAbortedError|Timeout|ConnectTimeout|ReadTimeout|TimeoutError)$/ },
  // Not bare ClientError: botocore uses that name too
  { platform: 'python', type: /^aiohttp\.|(^|\.)(ClientConnectorError|ClientConnectionError|ServerDisconnectedError|ClientOSError)$/ },
  { platform: 'python', type: /^httpx\.(ConnectError|ReadError|WriteError|NetworkError|ConnectTimeout|ReadTimeout|PoolTimeout)$/ },

  // Node.js: the code is usually in the message ("read ECONNRESET")
  { platform: 'node', message: /\b(ECONNRESET|ETIMEDOUT|ENOTFOUND|ECONNREFUSED|EAI_AGAIN|EPIPE|ESOCKETTIMEDOUT|UND_ERR_CONNECT_TIMEOUT)\b/ },
  { platform: 'node', type: /^(FetchError|ConnectTimeoutError|SocketError)$/ },
];
