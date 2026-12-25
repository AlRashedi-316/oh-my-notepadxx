/**
 * Oh My NotepadXX — Opt-In Localhost Loopback MCP Bridge Client (Phase 2B)
 *
 * Connects ONLY when explicitly started by the user to `ws://127.0.0.1:<port>/ws?token=...`.
 * Strictly rejects any non-127.0.0.1 hostname/URL, persists a 256-bit CSPRNG pairing token
 * in IndexedDB (with in-memory fallback), and dispatches JSON-RPC 2.0 requests for the
 * 8 live whiteboard/diagram methods to an injected WhiteboardBridgeHandlers interface.
 */

import { openDB, type IDBPDatabase } from 'idb';
import { generateSecureToken } from './crypto-security';
import type {
  McpActivityEntry,
  McpSyncReason,
  McpSyncedTab,
  McpWorkspaceSyncPayload,
} from './mcp-workspace-sync';

export type {
  McpActivityEntry,
  McpSyncReason,
  McpSyncedTab,
  McpWorkspaceSyncPayload,
};

export const DEFAULT_BRIDGE_PORT = 31600;
export const LOOPBACK_BRIDGE_HOST = '127.0.0.1';
export const LOOPBACK_BRIDGE_PATH = '/ws';

export const MCP_BRIDGE_DB_NAME = 'notepadxx-mcp';
export const MCP_BRIDGE_DB_VERSION = 1;
export const MCP_TOKEN_STORE_NAME = 'tokens';
export const MCP_DEFAULT_TOKEN_ID = 'loopback-pairing-token';
export const MCP_BRIDGE_CONFIG_ID = 'loopback-bridge-config';
export const PAIRING_TOKEN_BYTE_LENGTH = 32; // 256 bits -> 64 lowercase hex characters

export const RECONNECT_BACKOFF_MS = [1000, 2000, 4000, 8000, 15000] as const;

export interface McpBridgeConfig {
  port: number;
  token: string;
  autoConnect: boolean;
  updatedAt: number;
}

export const JSON_RPC_ERROR_CODES = {
  PARSE_ERROR: -32700,
  INVALID_REQUEST: -32600,
  METHOD_NOT_FOUND: -32601,
  INVALID_PARAMS: -32602,
  INTERNAL_ERROR: -32603,
} as const;

export const WHITEBOARD_BRIDGE_METHODS = [
  'read_whiteboard',
  'insert_whiteboard_stencil',
  'mutate_whiteboard_elements',
  'control_whiteboard_viewport',
  'export_whiteboard',
  'render_diagram',
  'browse_whiteboard_marketplace',
  'install_whiteboard_library',
] as const;

export type WhiteboardBridgeMethod = (typeof WHITEBOARD_BRIDGE_METHODS)[number];

export interface ReadWhiteboardParams {
  includeFiles?: boolean;
  includeAppState?: boolean;
  selectedOnly?: boolean;
}

export interface ReadWhiteboardResult {
  elements: unknown[];
  appState?: Record<string, unknown>;
  files?: Record<string, unknown>;
  selectedElementIds?: Record<string, boolean>;
  viewport?: {
    scrollX: number;
    scrollY: number;
    zoom: number;
  };
}

export interface InsertWhiteboardStencilParams {
  stencilId: string;
  x?: number;
  y?: number;
  scale?: number;
  groupIds?: string[];
}

export interface InsertWhiteboardStencilResult {
  insertedIds: string[];
  stencilId: string;
}

export type WhiteboardMutationAction = 'create' | 'update' | 'delete' | 'group' | 'ungroup';

export interface WhiteboardMutationOperation {
  action: WhiteboardMutationAction;
  id?: string;
  ids?: string[];
  element?: Record<string, unknown>;
  patch?: Record<string, unknown>;
  groupId?: string;
}

export interface MutateWhiteboardElementsParams {
  operations: WhiteboardMutationOperation[];
  expectedVersion?: number;
  replace?: boolean;
}

export interface MutateWhiteboardElementsResult {
  applied: number;
  elementIds?: string[];
  version?: number;
}

export type ViewportControlAction = 'pan' | 'zoom' | 'scroll_to_content' | 'reset';

export interface ControlWhiteboardViewportParams {
  action?: ViewportControlAction;
  scrollX?: number;
  scrollY?: number;
  zoom?: number;
  scrollToContent?: boolean;
  elementIds?: string[];
}

export interface ControlWhiteboardViewportResult {
  scrollX: number;
  scrollY: number;
  zoom: number;
}

export type ExportWhiteboardFormat = 'png' | 'svg' | 'json' | 'excalidraw';

export interface ExportWhiteboardParams {
  format: ExportWhiteboardFormat;
  scale?: number;
  exportBackground?: boolean;
  darkMode?: boolean;
  selectedOnly?: boolean;
}

export interface ExportWhiteboardResult {
  format: ExportWhiteboardFormat;
  mimeType: string;
  data: string;
  encoding?: 'utf-8' | 'base64';
}

export type RenderDiagramDirection = 'mermaid_to_excalidraw' | 'excalidraw_to_mermaid';

export interface RenderDiagramParams {
  direction?: RenderDiagramDirection;
  mermaid?: string;
  source?: string;
  elements?: unknown[];
  useCurrentScene?: boolean;
  applyToCanvas?: boolean;
  fontSize?: number;
}

export interface RenderDiagramResult {
  direction: RenderDiagramDirection;
  mermaid?: string;
  elements?: unknown[];
  files?: Record<string, unknown>;
  applied?: boolean;
}

export type WhiteboardMarketplaceSource = 'all' | 'local' | 'marketplace';

export interface BrowseWhiteboardMarketplaceParams {
  query?: string;
  category?: string;
  source?: WhiteboardMarketplaceSource;
  limit?: number;
}

export interface BrowseWhiteboardMarketplaceItem {
  source: 'local' | 'marketplace';
  id?: string;
  name: string;
  fullName?: string;
  description?: string;
  category: string;
  tier?: 'starter' | 'imported';
  libraryUrl?: string;
  catalogSource?: string;
  authors?: Array<string | { name?: string; url?: string }>;
  itemNames?: string[];
  ready: boolean;
  status: 'installed' | 'available_to_install';
}

export interface BrowseWhiteboardMarketplaceResult {
  online: boolean;
  source: WhiteboardMarketplaceSource;
  query: string;
  category: string | null;
  limit: number;
  totalLocalMatches: number;
  totalMarketplaceMatches: number;
  items: BrowseWhiteboardMarketplaceItem[];
  error?: string;
}

export interface InstallWhiteboardLibraryParams {
  libraryUrl: string;
  category?: string;
}

export interface InstallWhiteboardLibraryResult {
  libraryUrl: string;
  normalizedUrl: string;
  category: string;
  addedCount: number;
  totalLibraryItems: number;
  addedStencils: Array<{ id: string; name: string; category: string }>;
  mergedItems?: unknown[];
}

export interface WhiteboardBridgeHandlers {
  read_whiteboard: (
    params: ReadWhiteboardParams
  ) => Promise<ReadWhiteboardResult> | ReadWhiteboardResult;
  insert_whiteboard_stencil: (
    params: InsertWhiteboardStencilParams
  ) => Promise<InsertWhiteboardStencilResult> | InsertWhiteboardStencilResult;
  mutate_whiteboard_elements: (
    params: MutateWhiteboardElementsParams
  ) => Promise<MutateWhiteboardElementsResult> | MutateWhiteboardElementsResult;
  control_whiteboard_viewport: (
    params: ControlWhiteboardViewportParams
  ) => Promise<ControlWhiteboardViewportResult> | ControlWhiteboardViewportResult;
  export_whiteboard: (
    params: ExportWhiteboardParams
  ) => Promise<ExportWhiteboardResult> | ExportWhiteboardResult;
  render_diagram: (
    params: RenderDiagramParams
  ) => Promise<RenderDiagramResult> | RenderDiagramResult;
  browse_whiteboard_marketplace: (
    params: BrowseWhiteboardMarketplaceParams
  ) => Promise<BrowseWhiteboardMarketplaceResult> | BrowseWhiteboardMarketplaceResult;
  install_whiteboard_library: (
    params: InstallWhiteboardLibraryParams
  ) => Promise<InstallWhiteboardLibraryResult> | InstallWhiteboardLibraryResult;
}

export interface PairingTokenRecord {
  id: string;
  token: string;
  createdAt: number;
  rotatedAt: number;
}

export interface McpToolErrorResult {
  content: Array<{ type: 'text'; text: string }>;
  isError: true;
}

export type JsonRpcId = string | number | null;

export interface JsonRpcErrorObject {
  code: number;
  message: string;
  data?: unknown;
}

export interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: JsonRpcId;
  result?: unknown;
  error?: JsonRpcErrorObject;
}

export type McpConnectionState = 'disconnected' | 'connecting' | 'connected';

export interface WebSocketMessageEventLike {
  data: unknown;
}

export interface WebSocketCloseEventLike {
  code?: number;
  reason?: string;
}

export interface WebSocketLike {
  readonly readyState: number;
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: WebSocketMessageEventLike) => void) | null;
  onerror: ((event: unknown) => void) | null;
  onclose: ((event: WebSocketCloseEventLike) => void) | null;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

export interface McpLoopbackClientOptions {
  handlers: WhiteboardBridgeHandlers;
  port?: number;
  url?: string;
  token?: string;
  connectTimeoutMs?: number;
  autoReconnect?: boolean;
  handlerErrorMode?: 'mcp' | 'jsonrpc';
  webSocketFactory?: (url: string) => WebSocketLike;
  onStateChange?: (state: McpConnectionState) => void;
  onError?: (error: Error) => void;
  onWorkspaceSync?: (snapshot: McpWorkspaceSyncPayload) => void;
}

export interface McpConnectOverrides {
  port?: number;
  url?: string;
  token?: string;
  connectTimeoutMs?: number;
  autoReconnect?: boolean;
}

export class McpToolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'McpToolError';
  }
}

export class McpRpcError extends Error {
  readonly code: number;
  readonly data?: unknown;

  constructor(code: number, message: string, data?: unknown) {
    super(message);
    this.name = 'McpRpcError';
    this.code = code;
    this.data = data;
  }
}

const TOKEN_HEX_REGEX = /^[0-9a-f]{64}$/;
const WS_CONNECTING = 0;
const WS_OPEN = 1;

const memoryTokenStore = new Map<string, PairingTokenRecord>();
let memoryBridgeConfig: McpBridgeConfig | null = null;
let tokenDbPromise: Promise<IDBPDatabase | null> | null = null;
let customTokenDBProvider: (() => Promise<IDBPDatabase | null>) | null = null;

export function setTokenDBProviderForTesting(
  provider: (() => Promise<IDBPDatabase | null>) | null
): void {
  customTokenDBProvider = provider;
  tokenDbPromise = null;
  memoryTokenStore.clear();
  memoryBridgeConfig = null;
}

export function resetTokenStorageForTesting(): void {
  customTokenDBProvider = null;
  tokenDbPromise = null;
  memoryTokenStore.clear();
  memoryBridgeConfig = null;
}

async function getTokenDB(): Promise<IDBPDatabase | null> {
  if (customTokenDBProvider) {
    try {
      return await customTokenDBProvider();
    } catch {
      return null;
    }
  }
  if (typeof indexedDB === 'undefined') {
    return null;
  }
  if (!tokenDbPromise) {
    tokenDbPromise = openDB(MCP_BRIDGE_DB_NAME, MCP_BRIDGE_DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains(MCP_TOKEN_STORE_NAME)) {
          db.createObjectStore(MCP_TOKEN_STORE_NAME, { keyPath: 'id' });
        }
      },
    }).catch((err) => {
      console.warn('[mcp-client] Failed to open IndexedDB, falling back to memory store:', err);
      return null;
    });
  }
  return tokenDbPromise;
}

export function isValidPairingToken(token: unknown): token is string {
  return typeof token === 'string' && TOKEN_HEX_REGEX.test(token);
}

/**
 * Generates a 256-bit (32-byte, 64-hex-character) CSPRNG pairing token via Web Crypto.
 */
export function generatePairingToken(): string {
  if (typeof globalThis.crypto?.getRandomValues !== 'function') {
    throw new Error('CSPRNG crypto.getRandomValues is unavailable for pairing token generation.');
  }
  return generateSecureToken(PAIRING_TOKEN_BYTE_LENGTH);
}

async function persistTokenRecord(record: PairingTokenRecord): Promise<void> {
  memoryTokenStore.set(record.id, record);
  try {
    const db = await getTokenDB();
    if (db) {
      await db.put(MCP_TOKEN_STORE_NAME, record);
    }
  } catch (err) {
    console.warn('[mcp-client] Failed to persist pairing token in IndexedDB, using memory fallback:', err);
  }
}

export async function getPairingToken(
  tokenId: string = MCP_DEFAULT_TOKEN_ID
): Promise<PairingTokenRecord | null> {
  try {
    const db = await getTokenDB();
    if (db) {
      const record = (await db.get(MCP_TOKEN_STORE_NAME, tokenId)) as PairingTokenRecord | undefined;
      if (record && isValidPairingToken(record.token)) {
        memoryTokenStore.set(tokenId, record);
        return record;
      }
    }
  } catch (err) {
    console.warn('[mcp-client] Failed to read pairing token from IndexedDB, trying memory fallback:', err);
  }
  const fallback = memoryTokenStore.get(tokenId);
  return fallback && isValidPairingToken(fallback.token) ? fallback : null;
}

export async function getOrCreatePairingToken(
  tokenId: string = MCP_DEFAULT_TOKEN_ID
): Promise<PairingTokenRecord> {
  const existing = await getPairingToken(tokenId);
  if (existing) {
    return existing;
  }
  const now = Date.now();
  const record: PairingTokenRecord = {
    id: tokenId,
    token: generatePairingToken(),
    createdAt: now,
    rotatedAt: now,
  };
  await persistTokenRecord(record);
  return record;
}

export async function rotatePairingToken(
  tokenId: string = MCP_DEFAULT_TOKEN_ID
): Promise<PairingTokenRecord> {
  const existing = await getPairingToken(tokenId);
  let nextToken = generatePairingToken();
  if (existing && nextToken === existing.token) {
    nextToken = generatePairingToken();
  }
  const now = Date.now();
  const record: PairingTokenRecord = {
    id: tokenId,
    token: nextToken,
    createdAt: existing?.createdAt ?? now,
    rotatedAt: now,
  };
  await persistTokenRecord(record);
  return record;
}

export async function deletePairingToken(tokenId: string = MCP_DEFAULT_TOKEN_ID): Promise<void> {
  memoryTokenStore.delete(tokenId);
  try {
    const db = await getTokenDB();
    if (db) {
      await db.delete(MCP_TOKEN_STORE_NAME, tokenId);
    }
  } catch (err) {
    console.warn('[mcp-client] Failed to delete pairing token from IndexedDB:', err);
  }
}

export async function setPairingToken(
  token: string,
  tokenId: string = MCP_DEFAULT_TOKEN_ID
): Promise<PairingTokenRecord> {
  const normalized = token.trim().toLowerCase();
  if (!isValidPairingToken(normalized)) {
    throw new Error('Invalid pairing token: expected 64 lowercase hexadecimal characters.');
  }
  const existing = await getPairingToken(tokenId);
  const now = Date.now();
  const record: PairingTokenRecord = {
    id: tokenId,
    token: normalized,
    createdAt: existing?.createdAt ?? now,
    rotatedAt: now,
  };
  await persistTokenRecord(record);
  return record;
}

interface StoredBridgeConfigRecord extends McpBridgeConfig {
  id: string;
}

function isValidBridgeConfigRecord(raw: unknown): raw is McpBridgeConfig {
  if (!isPlainObject(raw)) return false;
  if (typeof raw.port !== 'number' || !Number.isInteger(raw.port) || raw.port < 1 || raw.port > 65535) {
    return false;
  }
  if (typeof raw.token !== 'string') return false;
  if (raw.token !== '' && !isValidPairingToken(raw.token)) return false;
  if (typeof raw.autoConnect !== 'boolean') return false;
  if (typeof raw.updatedAt !== 'number' || !Number.isFinite(raw.updatedAt)) return false;
  return true;
}

export async function saveBridgeConfig(
  config: Omit<McpBridgeConfig, 'updatedAt'> & { updatedAt?: number }
): Promise<McpBridgeConfig> {
  const port = validatePort(config.port);
  const token = config.token.trim().toLowerCase();
  const autoConnect = Boolean(config.autoConnect);
  if (token !== '' && !isValidPairingToken(token)) {
    throw new Error('Invalid pairing token in bridge config: expected 64 hex characters.');
  }
  if (autoConnect && !isValidPairingToken(token)) {
    throw new Error('A valid 64-hex pairing token is required when autoConnect is enabled.');
  }
  const updatedAt =
    typeof config.updatedAt === 'number' && Number.isFinite(config.updatedAt)
      ? config.updatedAt
      : Date.now();

  const cleanConfig: McpBridgeConfig = {
    port,
    token,
    autoConnect,
    updatedAt,
  };
  memoryBridgeConfig = cleanConfig;

  const storedRecord: StoredBridgeConfigRecord = {
    id: MCP_BRIDGE_CONFIG_ID,
    ...cleanConfig,
  };
  try {
    const db = await getTokenDB();
    if (db) {
      await db.put(MCP_TOKEN_STORE_NAME, storedRecord);
    }
  } catch (err) {
    console.warn('[mcp-client] Failed to persist bridge config in IndexedDB, using memory fallback:', err);
  }
  return cleanConfig;
}

export async function getBridgeConfig(): Promise<McpBridgeConfig | null> {
  try {
    const db = await getTokenDB();
    if (db) {
      const record = await db.get(MCP_TOKEN_STORE_NAME, MCP_BRIDGE_CONFIG_ID);
      if (isValidBridgeConfigRecord(record)) {
        const cleanConfig: McpBridgeConfig = {
          port: record.port,
          token: record.token,
          autoConnect: record.autoConnect,
          updatedAt: record.updatedAt,
        };
        memoryBridgeConfig = cleanConfig;
        return cleanConfig;
      }
    }
  } catch (err) {
    console.warn('[mcp-client] Failed to read bridge config from IndexedDB, trying memory fallback:', err);
  }
  return memoryBridgeConfig ? { ...memoryBridgeConfig } : null;
}

export async function clearBridgeConfig(): Promise<void> {
  memoryBridgeConfig = null;
  try {
    const db = await getTokenDB();
    if (db) {
      await db.delete(MCP_TOKEN_STORE_NAME, MCP_BRIDGE_CONFIG_ID);
    }
  } catch (err) {
    console.warn('[mcp-client] Failed to clear bridge config from IndexedDB:', err);
  }
}

export function validatePort(port: number): number {
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid loopback bridge port: ${String(port)}. Expected integer 1..65535.`);
  }
  return port;
}

/**
 * Strictly validates that a WebSocket bridge URL uses `ws://127.0.0.1:<port>/...`
 * with an explicit port and no embedded credentials. Rejects localhost, IPv6, LAN,
 * public hosts, and non-ws protocols.
 */
const MAX_WS_FRAME_BYTES = 10 * 1024 * 1024;
const MAX_SANITIZE_DEPTH = 64;
const MAX_MUTATION_OPERATIONS = 500;
const MAX_SYNC_TABS = 500;

export function validateLoopbackBridgeUrl(rawUrl: string): URL {
  const safeDisplayUrl = rawUrl.split(/[?#]/)[0];
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid bridge URL: "${safeDisplayUrl}"`);
  }

  if (parsed.protocol !== 'ws:') {
    throw new Error(
      `Unsupported bridge protocol "${parsed.protocol}": only ws:// over 127.0.0.1 is permitted.`
    );
  }

  if (parsed.username !== '' || parsed.password !== '') {
    throw new Error('Bridge URL must not contain embedded credentials.');
  }

  if (parsed.hostname !== LOOPBACK_BRIDGE_HOST) {
    throw new Error(
      `Refusing non-127.0.0.1 bridge hostname "${parsed.hostname}": only ${LOOPBACK_BRIDGE_HOST} is permitted.`
    );
  }

  if (!parsed.port) {
    throw new Error('Bridge URL must specify an explicit port.');
  }
  validatePort(Number(parsed.port));

  if (parsed.hash !== '') {
    throw new Error('Bridge URL must not contain a fragment.');
  }
  if (parsed.pathname !== '' && parsed.pathname !== '/' && parsed.pathname !== LOOPBACK_BRIDGE_PATH) {
    throw new Error(`Unsupported bridge path "${parsed.pathname}": expected ${LOOPBACK_BRIDGE_PATH}.`);
  }

  return parsed;
}

export function buildLoopbackBridgeUrl(options: {
  port?: number;
  url?: string;
  token: string;
}): string {
  const token = options.token.trim().toLowerCase();
  if (!isValidPairingToken(token)) {
    throw new Error('Valid 64-hex pairing token is required to construct the loopback bridge URL.');
  }

  if (options.url !== undefined) {
    const parsed = validateLoopbackBridgeUrl(options.url);
    if (parsed.pathname === '' || parsed.pathname === '/') {
      parsed.pathname = LOOPBACK_BRIDGE_PATH;
    }
    parsed.searchParams.set('token', token);
    return parsed.toString();
  }

  const port = validatePort(options.port ?? DEFAULT_BRIDGE_PORT);
  const url = new URL(`ws://${LOOPBACK_BRIDGE_HOST}:${port}${LOOPBACK_BRIDGE_PATH}`);
  url.searchParams.set('token', token);
  return url.toString();
}

const FORBIDDEN_OBJECT_KEYS = new Set<string>(['__proto__', 'constructor', 'prototype']);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sanitizeUnknownValue(value: unknown, depth = 0): unknown {
  if (depth > MAX_SANITIZE_DEPTH) {
    throw new McpRpcError(
      JSON_RPC_ERROR_CODES.INVALID_PARAMS,
      'Invalid params: maximum nesting depth exceeded.'
    );
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeUnknownValue(item, depth + 1));
  }
  if (isPlainObject(value)) {
    return sanitizePlainObject(value, depth + 1);
  }
  return value;
}

function sanitizePlainObject(value: Record<string, unknown>, depth = 0): Record<string, unknown> {
  if (depth > MAX_SANITIZE_DEPTH) {
    throw new McpRpcError(
      JSON_RPC_ERROR_CODES.INVALID_PARAMS,
      'Invalid params: maximum nesting depth exceeded.'
    );
  }
  const clean: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (FORBIDDEN_OBJECT_KEYS.has(key)) {
      continue;
    }
    clean[key] = sanitizeUnknownValue(entry, depth + 1);
  }
  return clean;
}

function assertOptionalBoolean(obj: Record<string, unknown>, key: string): void {
  if (key in obj && obj[key] !== undefined && typeof obj[key] !== 'boolean') {
    throw new McpRpcError(
      JSON_RPC_ERROR_CODES.INVALID_PARAMS,
      `Invalid params: "${key}" must be a boolean.`
    );
  }
}

function assertOptionalString(obj: Record<string, unknown>, key: string): void {
  if (key in obj && obj[key] !== undefined && typeof obj[key] !== 'string') {
    throw new McpRpcError(
      JSON_RPC_ERROR_CODES.INVALID_PARAMS,
      `Invalid params: "${key}" must be a string.`
    );
  }
}

function assertOptionalFiniteNumber(obj: Record<string, unknown>, key: string): void {
  if (
    key in obj &&
    obj[key] !== undefined &&
    (typeof obj[key] !== 'number' || !Number.isFinite(obj[key]))
  ) {
    throw new McpRpcError(
      JSON_RPC_ERROR_CODES.INVALID_PARAMS,
      `Invalid params: "${key}" must be a finite number.`
    );
  }
}

function assertOptionalStringArray(obj: Record<string, unknown>, key: string): void {
  if (!(key in obj) || obj[key] === undefined) {
    return;
  }
  const value = obj[key];
  if (!Array.isArray(value) || !value.every((item) => typeof item === 'string')) {
    throw new McpRpcError(
      JSON_RPC_ERROR_CODES.INVALID_PARAMS,
      `Invalid params: "${key}" must be an array of strings.`
    );
  }
}

function requireParamsObject(rawParams: unknown): Record<string, unknown> {
  if (rawParams === undefined || rawParams === null) {
    return {};
  }
  if (!isPlainObject(rawParams)) {
    throw new McpRpcError(
      JSON_RPC_ERROR_CODES.INVALID_PARAMS,
      'Invalid params: expected a JSON object.'
    );
  }
  return sanitizePlainObject(rawParams);
}

function validateReadWhiteboardParams(rawParams: unknown): ReadWhiteboardParams {
  const params = requireParamsObject(rawParams);
  assertOptionalBoolean(params, 'includeFiles');
  assertOptionalBoolean(params, 'includeAppState');
  assertOptionalBoolean(params, 'selectedOnly');
  return params as ReadWhiteboardParams;
}

function validateInsertStencilParams(rawParams: unknown): InsertWhiteboardStencilParams {
  const params = requireParamsObject(rawParams);
  if (typeof params.stencilId !== 'string' || params.stencilId.trim().length === 0) {
    throw new McpRpcError(
      JSON_RPC_ERROR_CODES.INVALID_PARAMS,
      'Invalid params: "stencilId" must be a non-empty string.'
    );
  }
  assertOptionalFiniteNumber(params, 'x');
  assertOptionalFiniteNumber(params, 'y');
  assertOptionalFiniteNumber(params, 'scale');
  if (typeof params.scale === 'number' && params.scale <= 0) {
    throw new McpRpcError(
      JSON_RPC_ERROR_CODES.INVALID_PARAMS,
      'Invalid params: "scale" must be positive.'
    );
  }
  assertOptionalStringArray(params, 'groupIds');
  return params as unknown as InsertWhiteboardStencilParams;
}

const MUTATION_ACTIONS = new Set<string>(['create', 'update', 'delete', 'group', 'ungroup']);

function validateMutateElementsParams(rawParams: unknown): MutateWhiteboardElementsParams {
  const params = requireParamsObject(rawParams);
  if (!Array.isArray(params.operations) || params.operations.length === 0) {
    throw new McpRpcError(
      JSON_RPC_ERROR_CODES.INVALID_PARAMS,
      'Invalid params: "operations" must be a non-empty array.'
    );
  }
  if (params.operations.length > MAX_MUTATION_OPERATIONS) {
    throw new McpRpcError(
      JSON_RPC_ERROR_CODES.INVALID_PARAMS,
      `Invalid params: "operations" exceeds maximum length of ${MAX_MUTATION_OPERATIONS}.`
    );
  }
  assertOptionalFiniteNumber(params, 'expectedVersion');
  assertOptionalBoolean(params, 'replace');

  const sanitizedOps: WhiteboardMutationOperation[] = [];
  for (let i = 0; i < params.operations.length; i++) {
    const op = params.operations[i];
    if (!isPlainObject(op)) {
      throw new McpRpcError(
        JSON_RPC_ERROR_CODES.INVALID_PARAMS,
        `Invalid params: operations[${i}] must be an object.`
      );
    }
    if (typeof op.action !== 'string' || !MUTATION_ACTIONS.has(op.action)) {
      throw new McpRpcError(
        JSON_RPC_ERROR_CODES.INVALID_PARAMS,
        `Invalid params: operations[${i}].action must be one of create, update, delete, group, ungroup.`
      );
    }
    if (op.action === 'create' && !isPlainObject(op.element)) {
      throw new McpRpcError(
        JSON_RPC_ERROR_CODES.INVALID_PARAMS,
        `Invalid params: operations[${i}].element must be an object for create.`
      );
    }
    if (
      op.action === 'update' &&
      (typeof op.id !== 'string' || op.id.length === 0 || (!isPlainObject(op.patch) && !isPlainObject(op.element)))
    ) {
      throw new McpRpcError(
        JSON_RPC_ERROR_CODES.INVALID_PARAMS,
        `Invalid params: operations[${i}] requires "id" and "patch" or "element" for update.`
      );
    }
    if (
      op.action === 'delete' &&
      (typeof op.id !== 'string' || op.id.length === 0) &&
      (!Array.isArray(op.ids) || op.ids.length === 0 || !op.ids.every((v) => typeof v === 'string'))
    ) {
      throw new McpRpcError(
        JSON_RPC_ERROR_CODES.INVALID_PARAMS,
        `Invalid params: operations[${i}] requires "id" or non-empty "ids" for delete.`
      );
    }
    if (
      (op.action === 'group' || op.action === 'ungroup') &&
      (!Array.isArray(op.ids) || op.ids.length === 0 || !op.ids.every((v) => typeof v === 'string'))
    ) {
      throw new McpRpcError(
        JSON_RPC_ERROR_CODES.INVALID_PARAMS,
        `Invalid params: operations[${i}] requires non-empty string array "ids" for ${op.action}.`
      );
    }

    const sanitizedOp: WhiteboardMutationOperation = {
      ...(op as unknown as WhiteboardMutationOperation),
    };
    if (isPlainObject(op.element)) {
      sanitizedOp.element = sanitizePlainObject(op.element);
    }
    if (isPlainObject(op.patch)) {
      sanitizedOp.patch = sanitizePlainObject(op.patch);
    }
    sanitizedOps.push(sanitizedOp);
  }
  return {
    ...(params as unknown as MutateWhiteboardElementsParams),
    operations: sanitizedOps,
  };
}

const VIEWPORT_ACTIONS = new Set<string>(['pan', 'zoom', 'scroll_to_content', 'reset']);

function validateControlViewportParams(rawParams: unknown): ControlWhiteboardViewportParams {
  const params = requireParamsObject(rawParams);
  if (params.action !== undefined) {
    if (typeof params.action !== 'string' || !VIEWPORT_ACTIONS.has(params.action)) {
      throw new McpRpcError(
        JSON_RPC_ERROR_CODES.INVALID_PARAMS,
        'Invalid params: "action" must be one of pan, zoom, scroll_to_content, reset.'
      );
    }
  }
  assertOptionalFiniteNumber(params, 'scrollX');
  assertOptionalFiniteNumber(params, 'scrollY');
  assertOptionalFiniteNumber(params, 'zoom');
  if (typeof params.zoom === 'number' && params.zoom <= 0) {
    throw new McpRpcError(
      JSON_RPC_ERROR_CODES.INVALID_PARAMS,
      'Invalid params: "zoom" must be greater than 0.'
    );
  }
  assertOptionalBoolean(params, 'scrollToContent');
  assertOptionalStringArray(params, 'elementIds');

  const hasDirective =
    params.action !== undefined ||
    params.scrollX !== undefined ||
    params.scrollY !== undefined ||
    params.zoom !== undefined ||
    params.scrollToContent !== undefined;
  if (!hasDirective) {
    throw new McpRpcError(
      JSON_RPC_ERROR_CODES.INVALID_PARAMS,
      'Invalid params: at least one viewport control field (action, scrollX, scrollY, zoom, scrollToContent) is required.'
    );
  }

  return params as ControlWhiteboardViewportParams;
}

const EXPORT_FORMATS = new Set<string>(['png', 'svg', 'json', 'excalidraw']);

function validateExportWhiteboardParams(rawParams: unknown): ExportWhiteboardParams {
  const params = requireParamsObject(rawParams);
  if (typeof params.format !== 'string' || !EXPORT_FORMATS.has(params.format)) {
    throw new McpRpcError(
      JSON_RPC_ERROR_CODES.INVALID_PARAMS,
      'Invalid params: "format" must be one of png, svg, json, excalidraw.'
    );
  }
  assertOptionalFiniteNumber(params, 'scale');
  if (typeof params.scale === 'number' && params.scale <= 0) {
    throw new McpRpcError(
      JSON_RPC_ERROR_CODES.INVALID_PARAMS,
      'Invalid params: "scale" must be positive.'
    );
  }
  assertOptionalBoolean(params, 'exportBackground');
  assertOptionalBoolean(params, 'darkMode');
  assertOptionalBoolean(params, 'selectedOnly');
  return params as unknown as ExportWhiteboardParams;
}

const RENDER_DIRECTIONS = new Set<string>(['mermaid_to_excalidraw', 'excalidraw_to_mermaid']);

function validateRenderDiagramParams(rawParams: unknown): RenderDiagramParams {
  const params = requireParamsObject(rawParams);
  if (params.direction !== undefined) {
    if (typeof params.direction !== 'string' || !RENDER_DIRECTIONS.has(params.direction)) {
      throw new McpRpcError(
        JSON_RPC_ERROR_CODES.INVALID_PARAMS,
        'Invalid params: "direction" must be mermaid_to_excalidraw or excalidraw_to_mermaid.'
      );
    }
  }
  assertOptionalBoolean(params, 'useCurrentScene');
  assertOptionalBoolean(params, 'applyToCanvas');
  assertOptionalFiniteNumber(params, 'fontSize');

  const mermaidSource = typeof params.mermaid === 'string' ? params.mermaid : params.source;
  if (params.mermaid !== undefined && typeof params.mermaid !== 'string') {
    throw new McpRpcError(
      JSON_RPC_ERROR_CODES.INVALID_PARAMS,
      'Invalid params: "mermaid" must be a string.'
    );
  }
  if (params.source !== undefined && typeof params.source !== 'string') {
    throw new McpRpcError(
      JSON_RPC_ERROR_CODES.INVALID_PARAMS,
      'Invalid params: "source" must be a string.'
    );
  }
  if (params.elements !== undefined && !Array.isArray(params.elements)) {
    throw new McpRpcError(
      JSON_RPC_ERROR_CODES.INVALID_PARAMS,
      'Invalid params: "elements" must be an array.'
    );
  }

  const inferredDirection: RenderDiagramDirection | undefined =
    (params.direction as RenderDiagramDirection | undefined) ??
    (typeof mermaidSource === 'string'
      ? 'mermaid_to_excalidraw'
      : Array.isArray(params.elements) || params.useCurrentScene === true
        ? 'excalidraw_to_mermaid'
        : undefined);

  if (!inferredDirection) {
    throw new McpRpcError(
      JSON_RPC_ERROR_CODES.INVALID_PARAMS,
      'Invalid params: provide "mermaid"/"source" or "elements"/"useCurrentScene".'
    );
  }

  if (inferredDirection === 'mermaid_to_excalidraw') {
    if (typeof mermaidSource !== 'string' || mermaidSource.trim().length === 0) {
      throw new McpRpcError(
        JSON_RPC_ERROR_CODES.INVALID_PARAMS,
        'Invalid params: non-empty "mermaid" or "source" string is required for mermaid_to_excalidraw.'
      );
    }
  } else if (!Array.isArray(params.elements) && params.useCurrentScene !== true) {
    throw new McpRpcError(
      JSON_RPC_ERROR_CODES.INVALID_PARAMS,
      'Invalid params: "elements" array or "useCurrentScene: true" is required for excalidraw_to_mermaid.'
    );
  }

  return {
    ...(params as RenderDiagramParams),
    direction: inferredDirection,
  };
}

const MARKETPLACE_SOURCES = new Set<string>(['all', 'local', 'marketplace']);

function validateBrowseMarketplaceParams(
  rawParams: unknown
): BrowseWhiteboardMarketplaceParams {
  const params = requireParamsObject(rawParams);
  assertOptionalString(params, 'query');
  assertOptionalString(params, 'category');

  if (params.source !== undefined) {
    if (typeof params.source !== 'string' || !MARKETPLACE_SOURCES.has(params.source)) {
      throw new McpRpcError(
        JSON_RPC_ERROR_CODES.INVALID_PARAMS,
        'Invalid params: "source" must be one of all, local, marketplace.'
      );
    }
  }

  if (params.limit !== undefined) {
    if (
      typeof params.limit !== 'number' ||
      !Number.isInteger(params.limit) ||
      params.limit < 1 ||
      params.limit > 50
    ) {
      throw new McpRpcError(
        JSON_RPC_ERROR_CODES.INVALID_PARAMS,
        'Invalid params: "limit" must be an integer between 1 and 50.'
      );
    }
  }

  return params as BrowseWhiteboardMarketplaceParams;
}

function validateInstallLibraryParams(
  rawParams: unknown
): InstallWhiteboardLibraryParams {
  const params = requireParamsObject(rawParams);
  if (typeof params.libraryUrl !== 'string' || params.libraryUrl.trim().length === 0) {
    throw new McpRpcError(
      JSON_RPC_ERROR_CODES.INVALID_PARAMS,
      'Invalid params: "libraryUrl" must be a non-empty string.'
    );
  }
  assertOptionalString(params, 'category');
  return params as unknown as InstallWhiteboardLibraryParams;
}

function makeErrorResponse(
  id: JsonRpcId,
  code: number,
  message: string,
  data?: unknown
): JsonRpcResponse {
  return {
    jsonrpc: '2.0',
    id,
    error: data !== undefined ? { code, message, data } : { code, message },
  };
}

function makeMcpIsErrorResponse(id: JsonRpcId, message: string): JsonRpcResponse {
  const payload: McpToolErrorResult = {
    content: [{ type: 'text', text: message }],
    isError: true,
  };
  return {
    jsonrpc: '2.0',
    id,
    result: payload,
  };
}

function isWhiteboardMethod(method: string): method is WhiteboardBridgeMethod {
  return (WHITEBOARD_BRIDGE_METHODS as readonly string[]).includes(method);
}

const VALID_SYNC_REASONS = new Set<McpSyncReason>(['connect', 'resync', 'tool_mutation']);

function assertOptionalNullableString(obj: Record<string, unknown>, key: string): string | null {
  const val = obj[key];
  if (val === undefined || val === null) {
    return null;
  }
  if (typeof val !== 'string') {
    throw new McpRpcError(
      JSON_RPC_ERROR_CODES.INVALID_PARAMS,
      `Invalid workspace sync payload: "${key}" must be a string or null.`
    );
  }
  return val;
}

function validateWorkspaceSyncPayload(rawPayload: unknown): McpWorkspaceSyncPayload {
  if (!isPlainObject(rawPayload)) {
    throw new McpRpcError(
      JSON_RPC_ERROR_CODES.INVALID_PARAMS,
      'Invalid workspace sync payload: expected an object.'
    );
  }
  const clean = sanitizePlainObject(rawPayload);

  if (typeof clean.seq !== 'number' || !Number.isFinite(clean.seq) || clean.seq < 0) {
    throw new McpRpcError(
      JSON_RPC_ERROR_CODES.INVALID_PARAMS,
      'Invalid workspace sync payload: "seq" must be a non-negative finite number.'
    );
  }

  let reason: McpSyncReason = 'resync';
  if (clean.reason !== undefined) {
    if (typeof clean.reason !== 'string' || !VALID_SYNC_REASONS.has(clean.reason as McpSyncReason)) {
      throw new McpRpcError(
        JSON_RPC_ERROR_CODES.INVALID_PARAMS,
        'Invalid workspace sync payload: "reason" must be connect, resync, or tool_mutation.'
      );
    }
    reason = clean.reason as McpSyncReason;
  }

  const tool = assertOptionalNullableString(clean, 'tool');
  const action = assertOptionalNullableString(clean, 'action');
  const summary = assertOptionalNullableString(clean, 'summary');
  const activeTabId = assertOptionalNullableString(clean, 'activeTabId');

  let timestampMs = Date.now();
  if (clean.timestampMs !== undefined) {
    if (typeof clean.timestampMs !== 'number' || !Number.isFinite(clean.timestampMs)) {
      throw new McpRpcError(
        JSON_RPC_ERROR_CODES.INVALID_PARAMS,
        'Invalid workspace sync payload: "timestampMs" must be a finite number.'
      );
    }
    timestampMs = clean.timestampMs;
  }

  const closedTabIds: string[] = [];
  if (clean.closedTabIds !== undefined) {
    if (
      !Array.isArray(clean.closedTabIds) ||
      !clean.closedTabIds.every((id) => typeof id === 'string')
    ) {
      throw new McpRpcError(
        JSON_RPC_ERROR_CODES.INVALID_PARAMS,
        'Invalid workspace sync payload: "closedTabIds" must be an array of strings.'
      );
    }
    closedTabIds.push(...clean.closedTabIds);
  }

  if (!Array.isArray(clean.tabs)) {
    throw new McpRpcError(
      JSON_RPC_ERROR_CODES.INVALID_PARAMS,
      'Invalid workspace sync payload: "tabs" must be an array.'
    );
  }
  if (clean.tabs.length > MAX_SYNC_TABS) {
    throw new McpRpcError(
      JSON_RPC_ERROR_CODES.INVALID_PARAMS,
      `Invalid workspace sync payload: "tabs" exceeds maximum length of ${MAX_SYNC_TABS}.`
    );
  }

  const tabs: McpSyncedTab[] = [];
  for (let i = 0; i < clean.tabs.length; i++) {
    const rawTab = clean.tabs[i];
    if (!isPlainObject(rawTab)) {
      throw new McpRpcError(
        JSON_RPC_ERROR_CODES.INVALID_PARAMS,
        `Invalid workspace sync payload: tabs[${i}] must be an object.`
      );
    }
    if (typeof rawTab.mcpTabId !== 'string' || rawTab.mcpTabId.length === 0) {
      throw new McpRpcError(
        JSON_RPC_ERROR_CODES.INVALID_PARAMS,
        `Invalid workspace sync payload: tabs[${i}].mcpTabId must be a non-empty string.`
      );
    }
    if (typeof rawTab.name !== 'string') {
      throw new McpRpcError(
        JSON_RPC_ERROR_CODES.INVALID_PARAMS,
        `Invalid workspace sync payload: tabs[${i}].name must be a string.`
      );
    }
    if (typeof rawTab.language !== 'string') {
      throw new McpRpcError(
        JSON_RPC_ERROR_CODES.INVALID_PARAMS,
        `Invalid workspace sync payload: tabs[${i}].language must be a string.`
      );
    }
    if (typeof rawTab.content !== 'string') {
      throw new McpRpcError(
        JSON_RPC_ERROR_CODES.INVALID_PARAMS,
        `Invalid workspace sync payload: tabs[${i}].content must be a string.`
      );
    }
    if (typeof rawTab.dirty !== 'boolean') {
      throw new McpRpcError(
        JSON_RPC_ERROR_CODES.INVALID_PARAMS,
        `Invalid workspace sync payload: tabs[${i}].dirty must be a boolean.`
      );
    }
    if (typeof rawTab.revision !== 'number' || !Number.isFinite(rawTab.revision)) {
      throw new McpRpcError(
        JSON_RPC_ERROR_CODES.INVALID_PARAMS,
        `Invalid workspace sync payload: tabs[${i}].revision must be a finite number.`
      );
    }

    tabs.push({
      mcpTabId: rawTab.mcpTabId,
      name: rawTab.name,
      language: rawTab.language,
      content: rawTab.content,
      path: assertOptionalNullableString(rawTab, 'path'),
      relativePath: assertOptionalNullableString(rawTab, 'relativePath'),
      dirty: rawTab.dirty,
      revision: rawTab.revision,
    });
  }

  return {
    seq: clean.seq,
    reason,
    tool,
    action,
    summary,
    timestampMs,
    activeTabId,
    closedTabIds,
    tabs,
  };
}

interface PendingOutboundRequest {
  resolve: (value: McpWorkspaceSyncPayload) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout> | null;
}

/**
 * Opt-in browser client for the `127.0.0.1` loopback MCP WebSocket bridge.
 * Constructing an instance performs zero network I/O; callers must explicitly invoke `connect()`.
 */
export class McpLoopbackClient {
  private readonly handlers: WhiteboardBridgeHandlers;
  private readonly defaultPort: number;
  private readonly defaultUrl?: string;
  private readonly explicitToken?: string;
  private readonly defaultConnectTimeoutMs: number;
  private readonly handlerErrorMode: 'mcp' | 'jsonrpc';
  private readonly webSocketFactory: (url: string) => WebSocketLike;
  private readonly onStateChange?: (state: McpConnectionState) => void;
  private readonly onError?: (error: Error) => void;
  private readonly onWorkspaceSync?: (snapshot: McpWorkspaceSyncPayload) => void;

  private autoReconnectEnabled: boolean;
  private state: McpConnectionState = 'disconnected';
  private socket: WebSocketLike | null = null;
  private connectedUrl: string | null = null;
  private connectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempt = 0;
  private manualDisconnect = false;
  private lastConnectOverrides?: McpConnectOverrides;
  private rejectPendingConnect: ((err: Error) => void) | null = null;
  private outboundRequestSeq = 0;
  private readonly pendingOutboundRequests = new Map<string | number, PendingOutboundRequest>();

  constructor(options: McpLoopbackClientOptions) {
    this.handlers = options.handlers;
    this.defaultPort = validatePort(options.port ?? DEFAULT_BRIDGE_PORT);
    this.defaultUrl = options.url;
    this.explicitToken = options.token;
    this.defaultConnectTimeoutMs = options.connectTimeoutMs ?? 5000;
    this.autoReconnectEnabled = options.autoReconnect ?? false;
    this.handlerErrorMode = options.handlerErrorMode ?? 'mcp';
    this.webSocketFactory =
      options.webSocketFactory ??
      ((url: string) => {
        if (typeof WebSocket === 'undefined') {
          throw new Error('WebSocket API is unavailable in this environment.');
        }
        return new WebSocket(url) as unknown as WebSocketLike;
      });
    this.onStateChange = options.onStateChange;
    this.onError = options.onError;
    this.onWorkspaceSync = options.onWorkspaceSync;
  }

  getState(): McpConnectionState {
    return this.state;
  }

  isConnected(): boolean {
    return this.state === 'connected' && this.socket !== null;
  }

  getConnectedUrl(): string | null {
    return this.connectedUrl;
  }

  private setState(nextState: McpConnectionState): void {
    if (this.state !== nextState) {
      this.state = nextState;
      this.onStateChange?.(nextState);
    }
  }

  private clearConnectTimer(): void {
    if (this.connectTimer !== null) {
      clearTimeout(this.connectTimer);
      this.connectTimer = null;
    }
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private rejectAllPendingOutboundRequests(reason: string): void {
    for (const [id, pending] of this.pendingOutboundRequests.entries()) {
      if (pending.timer !== null) {
        clearTimeout(pending.timer);
      }
      this.pendingOutboundRequests.delete(id);
      pending.reject(new Error(reason));
    }
  }

  private scheduleReconnect(): void {
    if (this.manualDisconnect || !this.autoReconnectEnabled) {
      return;
    }
    this.clearReconnectTimer();
    const index = Math.min(this.reconnectAttempt, RECONNECT_BACKOFF_MS.length - 1);
    const delayMs = RECONNECT_BACKOFF_MS[index];
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.manualDisconnect || !this.autoReconnectEnabled || this.state !== 'disconnected') {
        return;
      }
      this.reconnectAttempt += 1;
      void this.connect(this.lastConnectOverrides).catch((err) => {
        this.onError?.(err instanceof Error ? err : new Error(String(err)));
        if (!this.manualDisconnect && this.autoReconnectEnabled && this.state === 'disconnected') {
          this.scheduleReconnect();
        }
      });
    }, delayMs);
  }

  private detachSocketHandlers(ws: WebSocketLike): void {
    ws.onopen = null;
    ws.onmessage = null;
    ws.onerror = null;
    ws.onclose = null;
  }

  async connect(overrides?: McpConnectOverrides): Promise<void> {
    if (this.state !== 'disconnected') {
      throw new Error(`Cannot connect while client is in "${this.state}" state.`);
    }

    this.manualDisconnect = false;
    this.clearReconnectTimer();
    if (overrides?.autoReconnect !== undefined) {
      this.autoReconnectEnabled = overrides.autoReconnect;
    }
    this.lastConnectOverrides = overrides ? { ...overrides } : undefined;

    const token =
      overrides?.token ??
      this.explicitToken ??
      (await getOrCreatePairingToken()).token;

    const targetUrl = buildLoopbackBridgeUrl({
      port: overrides?.port ?? this.defaultPort,
      url: overrides?.url ?? this.defaultUrl,
      token,
    });

    const timeoutMs = overrides?.connectTimeoutMs ?? this.defaultConnectTimeoutMs;
    this.setState('connecting');

    return new Promise<void>((resolve, reject) => {
      let settled = false;
      let ws: WebSocketLike;
      try {
        ws = this.webSocketFactory(targetUrl);
      } catch (err) {
        this.setState('disconnected');
        reject(err instanceof Error ? err : new Error(String(err)));
        return;
      }

      this.socket = ws;
      this.connectedUrl = targetUrl;

      const failBeforeOpen = (err: Error) => {
        if (settled) return;
        settled = true;
        this.clearConnectTimer();
        this.rejectPendingConnect = null;
        this.detachSocketHandlers(ws);
        if (this.socket === ws) {
          this.socket = null;
          this.connectedUrl = null;
        }
        try {
          if (ws.readyState === WS_CONNECTING || ws.readyState === WS_OPEN) {
            ws.close(1000, 'Connection aborted');
          }
        } catch {
          // Ignore close errors during abort cleanup.
        }
        this.setState('disconnected');
        reject(err);
      };

      this.rejectPendingConnect = failBeforeOpen;

      if (timeoutMs > 0) {
        this.connectTimer = setTimeout(() => {
          failBeforeOpen(new Error(`Loopback bridge connection timed out after ${timeoutMs}ms.`));
        }, timeoutMs);
      }

      ws.onopen = () => {
        if (settled || this.socket !== ws) return;
        settled = true;
        this.clearConnectTimer();
        this.rejectPendingConnect = null;
        this.reconnectAttempt = 0;
        this.setState('connected');
        resolve();
      };

      ws.onmessage = (event: WebSocketMessageEventLike) => {
        if (this.socket !== ws) return;
        void this.handleSocketMessage(ws, event.data);
      };

      ws.onerror = () => {
        const err = new Error('Loopback bridge WebSocket error.');
        this.onError?.(err);
        if (!settled) {
          failBeforeOpen(err);
        }
      };

      ws.onclose = (event: WebSocketCloseEventLike) => {
        const reason = event?.reason ? `: ${event.reason}` : '';
        if (!settled) {
          failBeforeOpen(new Error(`Loopback bridge closed before opening${reason}`));
          return;
        }
        if (this.socket === ws) {
          this.detachSocketHandlers(ws);
          this.socket = null;
          this.connectedUrl = null;
          this.rejectAllPendingOutboundRequests('Loopback bridge disconnected.');
          this.setState('disconnected');
          if (!this.manualDisconnect && this.autoReconnectEnabled) {
            this.scheduleReconnect();
          }
        }
      };
    });
  }

  disconnect(): void {
    this.manualDisconnect = true;
    this.reconnectAttempt = 0;
    this.clearReconnectTimer();
    this.clearConnectTimer();
    const pendingReject = this.rejectPendingConnect;
    this.rejectPendingConnect = null;

    const ws = this.socket;
    this.socket = null;
    this.connectedUrl = null;

    if (ws) {
      this.detachSocketHandlers(ws);
      try {
        if (ws.readyState === WS_CONNECTING || ws.readyState === WS_OPEN) {
          ws.close(1000, 'Client disconnected');
        }
      } catch {
        // Ignore close errors on teardown.
      }
    }

    this.rejectAllPendingOutboundRequests('Loopback bridge disconnected.');
    this.setState('disconnected');
    if (pendingReject) {
      pendingReject(new Error('Loopback bridge disconnected.'));
    }
  }

  requestWorkspaceSync(timeoutMs = 5000): Promise<McpWorkspaceSyncPayload> {
    if (!this.isConnected() || !this.socket || this.socket.readyState !== WS_OPEN) {
      return Promise.reject(new Error('Cannot request workspace sync while bridge is disconnected.'));
    }

    const requestId = `sync-${++this.outboundRequestSeq}`;
    const payload = JSON.stringify({
      jsonrpc: '2.0',
      id: requestId,
      method: 'sync_workspace',
      params: {},
    });

    return new Promise<McpWorkspaceSyncPayload>((resolve, reject) => {
      const timer =
        timeoutMs > 0
          ? setTimeout(() => {
              if (this.pendingOutboundRequests.delete(requestId)) {
                reject(new Error(`sync_workspace timed out after ${timeoutMs}ms.`));
              }
            }, timeoutMs)
          : null;

      this.pendingOutboundRequests.set(requestId, { resolve, reject, timer });

      try {
        this.socket!.send(payload);
      } catch (err) {
        if (timer !== null) {
          clearTimeout(timer);
        }
        this.pendingOutboundRequests.delete(requestId);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  async rotateToken(): Promise<PairingTokenRecord> {
    if (this.state !== 'disconnected') {
      this.disconnect();
    }
    return rotatePairingToken();
  }

  private async handleSocketMessage(ws: WebSocketLike, rawData: unknown): Promise<void> {
    let text: string;
    if (typeof rawData === 'string') {
      const byteLength =
        rawData.length > MAX_WS_FRAME_BYTES
          ? rawData.length
          : new TextEncoder().encode(rawData).byteLength;
      if (byteLength > MAX_WS_FRAME_BYTES) {
        const response = JSON.stringify(
          makeErrorResponse(
            null,
            JSON_RPC_ERROR_CODES.INVALID_REQUEST,
            `Invalid Request: WebSocket frame exceeds ${MAX_WS_FRAME_BYTES} byte limit.`
          )
        );
        if (this.socket === ws && this.state === 'connected') {
          ws.send(response);
        }
        return;
      }
      text = rawData;
    } else if (rawData instanceof ArrayBuffer) {
      if (rawData.byteLength > MAX_WS_FRAME_BYTES) {
        const response = JSON.stringify(
          makeErrorResponse(
            null,
            JSON_RPC_ERROR_CODES.INVALID_REQUEST,
            `Invalid Request: WebSocket frame exceeds ${MAX_WS_FRAME_BYTES} byte limit.`
          )
        );
        if (this.socket === ws && this.state === 'connected') {
          ws.send(response);
        }
        return;
      }
      text = new TextDecoder().decode(new Uint8Array(rawData));
    } else if (ArrayBuffer.isView(rawData)) {
      if (rawData.byteLength > MAX_WS_FRAME_BYTES) {
        const response = JSON.stringify(
          makeErrorResponse(
            null,
            JSON_RPC_ERROR_CODES.INVALID_REQUEST,
            `Invalid Request: WebSocket frame exceeds ${MAX_WS_FRAME_BYTES} byte limit.`
          )
        );
        if (this.socket === ws && this.state === 'connected') {
          ws.send(response);
        }
        return;
      }
      text = new TextDecoder().decode(rawData);
    } else {
      const response = JSON.stringify(
        makeErrorResponse(
          null,
          JSON_RPC_ERROR_CODES.INVALID_REQUEST,
          'Invalid Request: unsupported non-text WebSocket frame.'
        )
      );
      if (this.socket === ws && this.state === 'connected') {
        ws.send(response);
      }
      return;
    }

    const reply = await this.dispatchMessage(text);
    if (reply !== null && this.socket === ws && this.state === 'connected') {
      ws.send(reply);
    }
  }

  /**
   * Parses, validates, and dispatches a single JSON-RPC 2.0 frame.
   * Returns a serialized JSON-RPC 2.0 response string, or `null` for valid notifications.
   */
  async dispatchMessage(raw: string): Promise<string | null> {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return JSON.stringify(
        makeErrorResponse(null, JSON_RPC_ERROR_CODES.PARSE_ERROR, `Parse error: ${msg}`)
      );
    }

    if (!isPlainObject(parsed)) {
      return JSON.stringify(
        makeErrorResponse(
          null,
          JSON_RPC_ERROR_CODES.INVALID_REQUEST,
          'Invalid Request: expected a JSON object.'
        )
      );
    }

    const hasId = 'id' in parsed && parsed.id !== undefined;
    let requestId: JsonRpcId = null;
    if (hasId) {
      const rawId = parsed.id;
      const validId =
        rawId === null ||
        typeof rawId === 'string' ||
        (typeof rawId === 'number' && Number.isFinite(rawId));
      if (!validId) {
        return JSON.stringify(
          makeErrorResponse(
            null,
            JSON_RPC_ERROR_CODES.INVALID_REQUEST,
            'Invalid Request: "id" must be a string, finite number, or null.'
          )
        );
      }
      requestId = rawId;
    }

    if (parsed.jsonrpc !== '2.0') {
      return JSON.stringify(
        makeErrorResponse(
          requestId,
          JSON_RPC_ERROR_CODES.INVALID_REQUEST,
          'Invalid Request: "jsonrpc" must be "2.0".'
        )
      );
    }

    // Distinguish incoming JSON-RPC responses (e.g. reply to `sync_workspace`) from requests.
    if (('result' in parsed || 'error' in parsed) && !('method' in parsed)) {
      if (typeof requestId === 'string' || typeof requestId === 'number') {
        const pending = this.pendingOutboundRequests.get(requestId);
        if (pending) {
          if (pending.timer !== null) {
            clearTimeout(pending.timer);
          }
          this.pendingOutboundRequests.delete(requestId);

          if ('error' in parsed && parsed.error !== undefined) {
            const rawErr = isPlainObject(parsed.error) ? sanitizePlainObject(parsed.error) : {};
            const code =
              typeof rawErr.code === 'number' && Number.isFinite(rawErr.code)
                ? rawErr.code
                : JSON_RPC_ERROR_CODES.INTERNAL_ERROR;
            const message =
              typeof rawErr.message === 'string' ? rawErr.message : 'MCP bridge RPC error.';
            pending.reject(new McpRpcError(code, message, rawErr.data));
          } else {
            try {
              const snapshot = validateWorkspaceSyncPayload(parsed.result);
              pending.resolve(snapshot);
            } catch (err) {
              pending.reject(err instanceof Error ? err : new Error(String(err)));
            }
          }
        }
      }
      return null;
    }

    if (typeof parsed.method !== 'string' || parsed.method.length === 0) {
      return JSON.stringify(
        makeErrorResponse(
          requestId,
          JSON_RPC_ERROR_CODES.INVALID_REQUEST,
          'Invalid Request: missing non-empty string "method".'
        )
      );
    }

    const method = parsed.method;
    if (method === 'workspace/sync') {
      try {
        const snapshot = validateWorkspaceSyncPayload(parsed.params);
        this.onWorkspaceSync?.(snapshot);
        if (!hasId) {
          return null;
        }
        return JSON.stringify({
          jsonrpc: '2.0',
          id: requestId,
          result: { received: true },
        } satisfies JsonRpcResponse);
      } catch (err) {
        if (!hasId) {
          this.onError?.(err instanceof Error ? err : new Error(String(err)));
          return null;
        }
        if (err instanceof McpRpcError) {
          return JSON.stringify(makeErrorResponse(requestId, err.code, err.message, err.data));
        }
        const message = err instanceof Error ? err.message : String(err);
        return JSON.stringify(
          makeErrorResponse(requestId, JSON_RPC_ERROR_CODES.INVALID_PARAMS, message)
        );
      }
    }

    if (!isWhiteboardMethod(method)) {
      if (!hasId) return null;
      return JSON.stringify(
        makeErrorResponse(
          requestId,
          JSON_RPC_ERROR_CODES.METHOD_NOT_FOUND,
          `Method not found: "${method}".`
        )
      );
    }

    let result: unknown;
    try {
      result = await this.invokeMethod(method, parsed.params);
    } catch (err) {
      if (!hasId) return null;
      if (err instanceof McpRpcError) {
        return JSON.stringify(makeErrorResponse(requestId, err.code, err.message, err.data));
      }
      const message = err instanceof Error ? err.message : String(err);
      if (this.handlerErrorMode === 'jsonrpc' && !(err instanceof McpToolError)) {
        return JSON.stringify(
          makeErrorResponse(requestId, JSON_RPC_ERROR_CODES.INTERNAL_ERROR, message)
        );
      }
      return JSON.stringify(makeMcpIsErrorResponse(requestId, message));
    }

    if (!hasId) {
      return null;
    }

    return JSON.stringify({
      jsonrpc: '2.0',
      id: requestId,
      result: result ?? null,
    } satisfies JsonRpcResponse);
  }

  private async invokeMethod(method: WhiteboardBridgeMethod, rawParams: unknown): Promise<unknown> {
    switch (method) {
      case 'read_whiteboard': {
        const params = validateReadWhiteboardParams(rawParams);
        return await this.handlers.read_whiteboard(params);
      }
      case 'insert_whiteboard_stencil': {
        const params = validateInsertStencilParams(rawParams);
        return await this.handlers.insert_whiteboard_stencil(params);
      }
      case 'mutate_whiteboard_elements': {
        const params = validateMutateElementsParams(rawParams);
        return await this.handlers.mutate_whiteboard_elements(params);
      }
      case 'control_whiteboard_viewport': {
        const params = validateControlViewportParams(rawParams);
        return await this.handlers.control_whiteboard_viewport(params);
      }
      case 'export_whiteboard': {
        const params = validateExportWhiteboardParams(rawParams);
        return await this.handlers.export_whiteboard(params);
      }
      case 'render_diagram': {
        const params = validateRenderDiagramParams(rawParams);
        return await this.handlers.render_diagram(params);
      }
      case 'browse_whiteboard_marketplace': {
        const params = validateBrowseMarketplaceParams(rawParams);
        return await this.handlers.browse_whiteboard_marketplace(params);
      }
      case 'install_whiteboard_library': {
        const params = validateInstallLibraryParams(rawParams);
        return await this.handlers.install_whiteboard_library(params);
      }
    }
  }
}
