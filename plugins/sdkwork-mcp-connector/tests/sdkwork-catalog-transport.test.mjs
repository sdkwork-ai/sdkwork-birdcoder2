import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';

import {
  catalogEntryToDescriptor,
  fetchSdkworkCatalogEntries,
} from '../src/sdkwork-catalog.js';

/**
 * The cloud catalog transport against the sdkwork-mcp contract.
 *
 * The deployment's `sdkwork-mcp` app answers the one-shot snapshot route and,
 * on a gateway that predates it, the generated SDK's paged `catalog.entries`
 * list. These cases pin the route, the dual-token headers the `/app` API
 * requires, the snapshot envelope (`data.entries`), and the paged fallback.
 */

/** A raw catalog entry in the wire shape `McpCatalogEntryRecord` serializes. */
const ENTRY = {
  id: '1',
  uuid: 'uuid-1',
  entry_key: 'notion',
  name: 'Notion',
  vendor: 'Notion Labs',
  category_code: 'productivity',
  category_name: 'Productivity',
  icon_ref: 'drive://icon/notion',
  homepage: 'https://notion.example',
  summary: 'Workspace docs',
  description: 'Read and write workspace pages',
  tags: ['docs', 'wiki'],
  featured: true,
  published: true,
  prompt_variables: [{ key: 'team' }],
  auth: { type: 'oauth' },
  servers: [{
    server_key: 'notion-remote',
    server_name: 'Notion Remote',
    url: 'https://mcp.notion.example/mcp',
    transport: 'streamable-http',
    headers: { 'X-Team': 'docs' },
    env: {},
    oauth_resource: 'https://mcp.notion.example',
    oauth_token_env: 'NOTION_TOKEN',
    credential_bindings: { token: { vault: 'notion' } },
    header_credential_bindings: { authorization: { vault: 'notion' } },
    sort_order: 1,
  }],
  prompts: [{ prompt_key: 'search', title: 'Search pages', text: 'Find the release notes', server_key: 'notion-remote' }],
};

/**
 * Bind one loopback server per case and always close it with all connections.
 * @param {(request: import('node:http').IncomingMessage, response: import('node:http').ServerResponse) => void} handler
 * @param {(baseUrl: string, requests: { method: string | undefined; url: string | undefined; headers: import('node:http').IncomingHttpHeaders }[]) => Promise<void>} run
 * @returns {Promise<void>} resolves after the case and its server are settled.
 */
async function withCatalogServer(handler, run) {
  const requests = [];
  const server = createServer((request, response) => {
    requests.push({ method: request.method, url: request.url, headers: request.headers });
    handler(request, response);
  });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('catalog fixture did not bind');
  try {
    await run(`http://127.0.0.1:${address.port}`, requests);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve, reject) => {
      server.close((error) => {
        if (error === undefined) resolve();
        else reject(error);
      });
    });
  }
}

/** Answer one App API success envelope. */
function ok(response, data) {
  response.writeHead(200, { 'content-type': 'application/json' });
  response.end(JSON.stringify({ code: 0, message: 'ok', data }));
}

test('reads the whole catalog from the snapshot route with both credentials', async () => {
  await withCatalogServer((request, response) => {
    if (request.url !== '/app/v3/api/mcp/catalog/snapshot') {
      response.writeHead(404, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ code: 40404, message: 'not found' }));
      return;
    }
    ok(response, { generation: '7', entries: [ENTRY] });
  }, async (baseUrl, requests) => {
    const entries = await fetchSdkworkCatalogEntries({
      apiBaseUrl: baseUrl,
      accessToken: 'static-token',
      authToken: 'iam-token',
    }, { timeoutMs: 5_000 });

    assert.equal(entries.length, 1);
    assert.equal(entries[0].entry_key, 'notion');
    assert.equal(requests.length, 1, 'a snapshot answer must not walk the paged list');
    assert.equal(requests[0].method, 'GET');
    assert.equal(requests[0].headers['access-token'], 'static-token');
    assert.equal(requests[0].headers.authorization, 'Bearer iam-token');
  });
});

test('falls back to the paged App SDK list when the gateway has no snapshot route', async () => {
  await withCatalogServer((request, response) => {
    if (request.url === '/app/v3/api/mcp/catalog/snapshot') {
      response.writeHead(404, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ code: 40404, message: 'not found' }));
      return;
    }
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (url.pathname !== '/app/v3/api/mcp/catalog/entries') {
      response.writeHead(404, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ code: 40404, message: 'not found' }));
      return;
    }
    const page = Number(url.searchParams.get('page') ?? '1');
    assert.equal(url.searchParams.get('page_size'), '100');
    if (page === 1) {
      ok(response, {
        items: [{ ...ENTRY, entry_key: 'first' }],
        pageInfo: { mode: 'offset', page: 1, pageSize: 100, totalItems: '2', totalPages: 2, hasMore: true },
      });
      return;
    }
    ok(response, {
      items: [{ ...ENTRY, entry_key: 'second' }],
      pageInfo: { mode: 'offset', page: 2, pageSize: 100, totalItems: '2', totalPages: 2, hasMore: false },
    });
  }, async (baseUrl, requests) => {
    const entries = await fetchSdkworkCatalogEntries({
      apiBaseUrl: baseUrl,
      accessToken: 'static-token',
      authToken: 'iam-token',
    }, { timeoutMs: 5_000 });

    assert.deepEqual(entries.map((entry) => entry.entry_key), ['first', 'second']);
    assert.deepEqual(requests.map((request) => new URL(request.url ?? '/', 'http://127.0.0.1').pathname), [
      '/app/v3/api/mcp/catalog/snapshot',
      '/app/v3/api/mcp/catalog/entries',
      '/app/v3/api/mcp/catalog/entries',
    ]);
    assert.equal(requests[1].headers['access-token'], 'static-token');
    assert.equal(requests[1].headers.authorization, 'Bearer iam-token');
  });
});

test('maps the sdkwork-mcp entry record onto the connector descriptor', () => {
  assert.deepEqual(catalogEntryToDescriptor(ENTRY), {
    schemaVersion: 1,
    id: 'notion',
    name: 'Notion',
    vendor: 'Notion Labs',
    icon: 'drive://icon/notion',
    category: 'Productivity',
    summary: 'Workspace docs',
    description: 'Read and write workspace pages',
    homepage: 'https://notion.example',
    tags: ['docs', 'wiki'],
    published: true,
    featured: true,
    promptVariables: [{ key: 'team' }],
    auth: { type: 'oauth' },
    prompts: [{ title: 'Search pages', text: 'Find the release notes', server: 'notion-remote' }],
    servers: [{
      serverKey: 'notion-remote',
      serverName: 'Notion Remote',
      url: 'https://mcp.notion.example/mcp',
      transport: 'streamable-http',
      headers: { 'X-Team': 'docs' },
      oauthResource: 'https://mcp.notion.example',
      oauthTokenEnv: 'NOTION_TOKEN',
      credentialBindings: { token: { vault: 'notion' } },
      headerCredentialBindings: { authorization: { vault: 'notion' } },
    }],
  });
});
