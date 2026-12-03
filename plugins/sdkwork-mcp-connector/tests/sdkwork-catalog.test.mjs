import assert from 'node:assert/strict';
import test from 'node:test';

import { readSdkworkCatalogSource } from '../src/sdkwork-catalog.js';

/**
 * The catalog source resolver, as the app-api credential bridge feeds it.
 *
 * `/app` catalog reads require both the static access token and the IAM user
 * token; the browser half (markets) hands the user token over through
 * `setCredentials`, which reaches this resolver as an override. These tests pin
 * the precedence and the returned shape the Host's catalog client consumes.
 */

/** Env keys the resolver reads; clear them so a developer machine cannot leak into a test. */
const HOST_KEYS = [
  'SDKWORK_BIRDCODER_PLATFORM_API_GATEWAY_HTTP_URL',
  'SDKWORK_BIRDCODER_APP_API_BASE_URL',
  'SDKWORK_BIRDCODER_APPLICATION_PUBLIC_HTTP_URL',
  'SDKWORK_ACCESS_TOKEN',
  'SDKWORK_BIRDCODER_ACCESS_TOKEN',
  'SDKWORK_BIRDCODER_AUTH_TOKEN',
  'SDKWORK_ACCESS_TOKEN_JWT',
];

/**
 * Run one case with a controlled host environment.
 * @param {Record<string, string>} values - keys to set; all other host keys are cleared.
 * @param {() => void} run - the case.
 */
function withHostEnv(values, run) {
  const saved = new Map();
  for (const key of HOST_KEYS) {
    saved.set(key, process.env[key]);
    delete process.env[key];
  }
  for (const [key, value] of Object.entries(values)) process.env[key] = value;
  try {
    run();
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test('resolves the IAM user token from an explicit override', () => {
  withHostEnv({}, () => {
    const source = readSdkworkCatalogSource(
      {},
      {
        apiBaseUrl: 'https://gw.example',
        accessToken: 'static-token',
        authToken: 'iam-token',
      },
    );
    assert.equal(source.apiBaseUrl, 'https://gw.example');
    assert.equal(source.accessToken, 'static-token');
    assert.equal(source.authToken, 'iam-token');
    assert.equal(source.origin, 'config');
  });
});

test('answers an empty user token when only the static credential is known', () => {
  withHostEnv({}, () => {
    const source = readSdkworkCatalogSource(
      {},
      { apiBaseUrl: 'https://gw.example', accessToken: 'static-token' },
    );
    assert.equal(source.authToken, '');
    assert.equal(source.accessToken, 'static-token');
    assert.equal(source.origin, 'config');
  });
});

test('falls back to the host environment keys', () => {
  withHostEnv(
    {
      SDKWORK_BIRDCODER_PLATFORM_API_GATEWAY_HTTP_URL: 'https://env.example/',
      SDKWORK_ACCESS_TOKEN: 'env-access',
      SDKWORK_BIRDCODER_AUTH_TOKEN: 'env-auth',
    },
    () => {
      const source = readSdkworkCatalogSource({}, {});
      assert.equal(source.apiBaseUrl, 'https://env.example');
      assert.equal(source.accessToken, 'env-access');
      assert.equal(source.authToken, 'env-auth');
      assert.equal(source.origin, 'environment');
    },
  );
});

test('returns the none origin with no configuration at all', () => {
  withHostEnv({}, () => {
    const source = readSdkworkCatalogSource({}, {});
    assert.equal(source.apiBaseUrl, '');
    assert.equal(source.accessToken, '');
    assert.equal(source.authToken, '');
    assert.equal(source.origin, 'none');
  });
});
