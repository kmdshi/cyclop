import { describe, expect, it } from 'vitest';
import { computeSeverity, isNetworkError, maxSeverity } from '../src/processing/severity';

const FLOWS = ['auth', 'payment', 'onboarding'];
const ex = (type: string, value = '', extra: Record<string, unknown> = {}) => ({ exception: { values: [{ type, value, ...extra }] } });
const handled = { mechanism: { type: 'generic', handled: true } };

describe('computeSeverity', () => {
  it('unhandled → critical', () => {
    expect(computeSeverity(ex('StateError', 'x', { mechanism: { type: 'onerror', handled: false } }), FLOWS)).toBe('critical');
  });

  it('level fatal → critical, even for network errors', () => {
    expect(computeSeverity({ level: 'fatal', ...ex('SocketException', 'Connection refused') }, FLOWS)).toBe('critical');
  });

  it('critical flow tag → critical (tags as object or pairs)', () => {
    expect(computeSeverity({ ...ex('E'), tags: { flow: 'payment' } }, FLOWS)).toBe('critical');
    expect(computeSeverity({ ...ex('E'), tags: [['flow', 'auth']] }, FLOWS)).toBe('critical');
    expect(computeSeverity({ ...ex('E'), tags: { flow: 'settings' } }, FLOWS)).toBe('medium');
    expect(computeSeverity({ ...ex('E'), tags: { flow: 'settings' } }, ['settings'])).toBe('critical');
  });

  it('outcome tags', () => {
    expect(computeSeverity({ ...ex('E'), tags: { outcome: 'error_screen' } }, FLOWS)).toBe('high');
    expect(computeSeverity({ ...ex('E'), tags: { outcome: 'recovered' } }, FLOWS)).toBe('medium');
  });

  it('handled network errors → low', () => {
    expect(computeSeverity(ex('SocketException', 'Failed host lookup', handled), FLOWS)).toBe('low');
  });

  it('warning/info → low, other handled → medium', () => {
    expect(computeSeverity({ level: 'warning', message: 'w' }, FLOWS)).toBe('low');
    expect(computeSeverity({ level: 'info', message: 'i' }, FLOWS)).toBe('low');
    expect(computeSeverity(ex('ValueError', 'bad', handled), FLOWS)).toBe('medium');
  });

  describe('severity tag override', () => {
    it('is used as-is and beats flow / outcome / network / level rules', () => {
      expect(computeSeverity({ ...ex('E'), tags: { severity: 'low', flow: 'payment' } }, FLOWS)).toBe('low');
      expect(computeSeverity({ ...ex('E'), tags: { severity: 'medium', outcome: 'error_screen' } }, FLOWS)).toBe('medium');
      expect(computeSeverity({ ...ex('SocketException', 'Connection refused', handled), tags: { severity: 'high' } }, FLOWS)).toBe('high');
      expect(computeSeverity({ level: 'warning', message: 'w', tags: { severity: 'critical' } }, FLOWS)).toBe('critical');
      expect(computeSeverity({ ...ex('E', 'x', handled), tags: [['severity', 'low']] }, FLOWS)).toBe('low');
    });

    it('cannot lower a fatal crash', () => {
      expect(computeSeverity({ level: 'fatal', ...ex('E'), tags: { severity: 'low' } }, FLOWS)).toBe('critical');
      expect(computeSeverity({ ...ex('E', 'x', { mechanism: { type: 'onerror', handled: false } }), tags: { severity: 'medium' } }, FLOWS)).toBe('critical');
    });

    it('is case-insensitive; unknown values are ignored and rules apply', () => {
      expect(computeSeverity({ ...ex('E'), tags: { severity: ' HIGH ' } }, FLOWS)).toBe('high');
      expect(computeSeverity({ ...ex('E'), tags: { severity: 'urgent', flow: 'auth' } }, FLOWS)).toBe('critical');
      expect(computeSeverity({ ...ex('SocketException', 'x', handled), tags: { severity: '' } }, FLOWS)).toBe('low');
    });
  });

  it('maxSeverity', () => {
    expect(maxSeverity('low', 'high')).toBe('high');
    expect(maxSeverity('critical', 'medium')).toBe('critical');
  });
});

describe('isNetworkError — platforms', () => {
  const yes: Array<[string, object]> = [
    ['Dart SocketException', ex('SocketException', 'OS Error: Connection refused')],
    ['Dart TimeoutException', ex('TimeoutException', 'Future not completed')],
    ['Dart HandshakeException', ex('HandshakeException', 'CERTIFICATE_VERIFY_FAILED')],
    ['Dart ClientException', ex('ClientException', 'Connection closed')],
    ['Swift NSURLErrorDomain type', ex('NSURLErrorDomain', 'Code: -1009')],
    ['Swift NSError meta', ex('SomeError', 'Code: -1001', { mechanism: { type: 'NSError', meta: { ns_error: { domain: 'NSURLErrorDomain', code: -1001 } } } })],
    ['JS Failed to fetch', ex('TypeError', 'Failed to fetch')],
    ['JS Safari Load failed', ex('TypeError', 'Load failed')],
    ['JS Firefox NetworkError', ex('TypeError', 'NetworkError when attempting to fetch resource.')],
    ['JS AbortError', ex('AbortError', 'The user aborted a request.')],
    ['JS NetworkError type', ex('NetworkError', 'x')],
    ['Python requests ConnectionError', ex('ConnectionError', 'Max retries exceeded', { module: 'requests.exceptions' })],
    ['Python requests Timeout', ex('ReadTimeout', 'Read timed out', { module: 'requests.exceptions' })],
    ['Python aiohttp', ex('ClientConnectorError', 'Cannot connect to host', { module: 'aiohttp.client_exceptions' })],
    ['Python aiohttp ClientError via module', ex('ClientError', 'x', { module: 'aiohttp.client_exceptions' })],
    ['Node ECONNRESET', ex('Error', 'read ECONNRESET')],
    ['Node ETIMEDOUT', ex('Error', 'connect ETIMEDOUT 10.0.0.1:443')],
    ['Node ENOTFOUND', ex('Error', 'getaddrinfo ENOTFOUND api.example.com')],
  ];
  for (const [name, ev] of yes) it(`network: ${name}`, () => expect(isNetworkError(ev)).toBe(true));

  const no: Array<[string, object]> = [
    ['JS TypeError undefined', ex('TypeError', "Cannot read properties of undefined (reading 'x')")],
    ['Dart FormatException', ex('FormatException', 'Unexpected character')],
    ['Python botocore ClientError', ex('ClientError', 'AccessDenied', { module: 'botocore.exceptions' })],
    ['Python KeyError', ex('KeyError', "'id'")],
    ['message only', { message: 'something' }],
  ];
  for (const [name, ev] of no) it(`not network: ${name}`, () => expect(isNetworkError(ev)).toBe(false));
});
