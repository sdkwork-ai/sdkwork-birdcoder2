import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  readHostRestrictionNames,
  readHostToolNames,
  supportsHostToolNames,
} from '../src/host-tool-names.js';

/**
 * The Host name adapter spans the published ToolsService shapes: current Hosts
 * enumerate through `getAll(scope)`, older published Hosts expose `view()` or
 * `definitions()`. These cases pin every shape without materializing schemas.
 */

test('reads current Host registrations through getAll', () => {
  const tools = {
    getAll(scope) {
      return scope === undefined
        ? [{ name: 'mcp__alpha__search' }, { name: 'mcp__alpha__write' }, { name: 'plain' }]
        : [{ name: 'mcp__alpha__search' }, { name: 'plain' }, { name: 'mcp_connector_discover' }];
    },
  };
  assert.equal(supportsHostToolNames(tools), true);
  assert.deepEqual(readHostToolNames(tools), [
    'mcp__alpha__search',
    'mcp__alpha__write',
    'plain',
  ]);
  assert.deepEqual(readHostRestrictionNames(tools, { id: 'agent-1' }), {
    visible: ['mcp__alpha__search', 'mcp_connector_discover', 'plain'],
    known: ['mcp__alpha__search', 'mcp__alpha__write', 'mcp_connector_discover', 'plain'],
    restrictable: ['mcp__alpha__search', 'mcp__alpha__write', 'plain'],
  });
});

test('keeps the legacy view() shape working beside getAll()', () => {
  const tools = {
    view(scope) {
      return {
        visible: new Map(scope === undefined
          ? [['mcp__alpha__search', {}], ['plain', {}]]
          : [['mcp__alpha__search', {}]]),
        knownNames: new Set(['mcp__alpha__search', 'mcp__alpha__write', 'plain']),
        restrictableNames: new Set(['mcp__alpha__search', 'mcp__alpha__write', 'plain']),
      };
    },
    getAll() {
      throw new Error('legacy Hosts must not be routed through getAll');
    },
  };
  assert.equal(supportsHostToolNames(tools), true);
  assert.deepEqual(readHostToolNames(tools), ['mcp__alpha__search', 'plain']);
  assert.deepEqual(readHostRestrictionNames(tools, { id: 'agent-1' }), {
    visible: ['mcp__alpha__search'],
    known: ['mcp__alpha__search', 'mcp__alpha__write', 'plain'],
    restrictable: ['mcp__alpha__search', 'mcp__alpha__write', 'plain'],
  });
});

test('refuses an unrecognized Host instead of treating it as empty', () => {
  assert.equal(supportsHostToolNames({}), false);
  assert.throws(() => readHostToolNames({}), /Host.*工具名称/);
  assert.throws(() => readHostRestrictionNames({}, { id: 'agent-1' }), /view unavailable/);
});
