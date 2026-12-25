/// <reference types="vitest/config" />
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'
import path from "path"
import fs from "node:fs"
import { createRequire } from 'node:module'
import { pwaWorkerSource } from './src/lib/pwa-worker-source'

// Keep the current/previous activated asset sets. The worker retires older builds
// only after a current-build sole-client census (or with no clients at all).
const pwaCacheId = `notepadxx-${Date.now()}`
const pwaPublicAssets = ['favicon.ico', 'logo.svg', 'apple-touch-icon-180x180.png', 'maskable-icon-512x512.png', 'pwa-64x64.png', 'pwa-192x192.png', 'pwa-512x512.png', 'logo.webp', 'logo.png']
const localeChunkRe = /^(?:assets\/)?[a-z]{2}-[A-Z]{2}-.*\.js$/;
const defaultLocaleChunkRe = /^(?:assets\/)?en-US-.*\.js$/;
const rootRequire = createRequire(import.meta.url)
const gitRequire = createRequire(rootRequire.resolve('isomorphic-git'))
const streamRequire = createRequire(gitRequire.resolve('readable-stream'))
const browserBuffer = streamRequire.resolve('buffer/')

const pkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'package.json'), 'utf8')) as { version: string }

// https://vite.dev/config/
export default defineConfig({
	define: {
		'import.meta.env.VITE_PWA_BUILD_ID': JSON.stringify(pwaCacheId),
		__APP_VERSION__: JSON.stringify(pkg.version),
	},
	plugins: [
		{
			name: 'resolve-vite-preload-helper',
			enforce: 'pre',
			resolveId(id) {
				if (id.includes('preload-helper') && !id.includes('.test.')) {
					return path.resolve(__dirname, 'src/lib/preload-helper.ts');
				}
			},
		},
		react({
			babel: {
				plugins: [['babel-plugin-react-compiler']],
			},
		}),
		tailwindcss(),
		{
			name: 'notepadxx-pwa-safety',
			apply: 'build',
			generateBundle(_options, bundle) {
				const bundleKeys = Object.keys(bundle);
				const assets = bundleKeys.filter(name => {
					if (!/\.(js|css|html|ico|png|svg|webp|ttf|woff2|wasm)$/.test(name)) return false;
					if (name.includes('fonts/Xiaolai') || name.includes('Xiaolai/')) return false;
					if (localeChunkRe.test(name) && !defaultLocaleChunkRe.test(name)) return false;
					return true;
				});
				this.emitFile({ type: 'asset', fileName: 'pwa-safety.js', source: pwaWorkerSource(pwaCacheId, [...new Set([...assets, ...pwaPublicAssets, 'index.html', 'pwa-safety.js'])]) });

				// Categorize optional assets for offline-manager
				const xiaolaiDir = path.resolve(__dirname, 'public/fonts/Xiaolai');
				let xiaolaiFonts: string[] = [];
				if (fs.existsSync(xiaolaiDir)) {
					xiaolaiFonts = fs.readdirSync(xiaolaiDir)
						.filter(f => f.endsWith('.woff2'))
						.map(f => `/fonts/Xiaolai/${f}`)
						.sort();
				}
				if (xiaolaiFonts.length === 0) {
					try {
						const raw = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'public/optional-assets.json'), 'utf8'));
						xiaolaiFonts = Array.isArray(raw.assets) ? raw.assets : [];
					} catch {
						// Fallback to empty list if optional-assets.json cannot be read
					}
				}

				const diagramRe = /^(assets\/)?(?:vendor-mermaid|mermaid(?:\.core)?|ExcalidrawWhiteboard|Excalidraw|WhiteboardModal|whiteboard|.*Diagram|diagram|timeline|pie|cose-bilkent|dagre|swimlanes|xychart|wardley|architecture|block|c4|cynefin|elk|er|error|eventmodeling|flow|flowDb|gantt|git|gitGraph|info|kanban(?:-definition)?|mindmap(?:-definition)?|packet|quadrant|radar|railroad(?:-(?:abnf|ebnf|peg))?|requirements?|roundRect|sankey|sequence|sizeCapture|state|treeView|treemap|venn|chunk|subset-(?:shared|worker)\.chunk)-|Assistant-.*\.woff2$/i;
				const syntaxRe = /^(assets\/)?(web-tree-sitter|tree-sitter|vendor-tree-sitter|vendor-monaco|.*\.worker|python|cpp|rust|sql|csharp|java|go|yaml|xml|markdown|typescript|javascript|html|css|json|php|ruby|shell|r|swift|kotlin|scala|dockerfile)-|\.wasm$/i;
				const localeRe = localeChunkRe;

				const diagramEngines: string[] = [];
				const syntaxHighlighters: string[] = [];
				const localePacks: string[] = [];

				for (const key of bundleKeys) {
					const normalized = key.startsWith('/') ? key : `/${key}`;
					if (localeRe.test(key) && !defaultLocaleChunkRe.test(key)) {
						localePacks.push(normalized);
					} else if (diagramRe.test(key)) {
						diagramEngines.push(normalized);
					} else if (syntaxRe.test(key)) {
						syntaxHighlighters.push(normalized);
					}
				}

				if (fs.existsSync(path.resolve(__dirname, 'public/fonts/Virgil/Virgil-Regular.woff2'))) {
					diagramEngines.push('/fonts/Virgil/Virgil-Regular.woff2');
				}

				const manifest = {
					version: pkg.version,
					description: 'Optional CJK Xiaolai fonts, diagram engines, syntax highlighters, and locale packs',
					assets: xiaolaiFonts,
					categories: {
						'typography-fonts': xiaolaiFonts,
						'diagram-engines': [...new Set(diagramEngines)].sort(),
						'syntax-highlighters': [...new Set(syntaxHighlighters)].sort(),
						'locale-packs': [...new Set(localePacks)].sort(),
					},
				};

				this.emitFile({
					type: 'asset',
					fileName: 'optional-assets.json',
					source: JSON.stringify(manifest, null, 2),
				});
			},
		},
			VitePWA({
				registerType: 'prompt',
				injectRegister: null,
				useCredentials: true,
				includeAssets: pwaPublicAssets,
				manifest: {
					name: 'Oh My NotepadXX',
					short_name: 'NotepadXX',
					description: 'A web-based notepad with dual-pane split editing, syntax highlighting and true offline support',
					start_url: '/',
					scope: '/',
					theme_color: '#0f172a',
					background_color: '#ffffff',
					display: 'standalone',
					icons: [
						{ src: 'pwa-64x64.png', sizes: '64x64', type: 'image/png' },
						{ src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' },
						{ src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
						{ src: 'maskable-icon-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }
					]
				},
				workbox: {
					cacheId: pwaCacheId,
					// Synchronous global initialization: do not rely on an AMD loader's
					// deferred factory to register fetch handlers during cold startup.
					inlineWorkboxRuntime: true,
					importScripts: ['pwa-safety.js'],
					clientsClaim: true,
					skipWaiting: false,
					navigateFallback: '/index.html',
					navigateFallbackDenylist: [/^\/api/],
					cleanupOutdatedCaches: false,
					maximumFileSizeToCacheInBytes: 15 * 1024 * 1024,
					globPatterns: ['**/*.{js,css,html,webmanifest,ttf,woff2,wasm,json}'],
					globIgnores: [
						'**/fonts/Xiaolai/**',
						'**/fonts/Xiaolai/*',
						'**/version.json',
					],
					dontCacheBustURLsMatching: /-[A-Za-z0-9_-]{8,}\./,
					manifestTransforms: [async (entries) => {
						const filtered = entries.filter(({ url }) => {
							const clean = url?.replace(/^\//, '');
							if (clean === 'manifest.webmanifest' || clean === 'sw.js' || clean === 'registerSW.js' || clean === 'version.json' || clean.startsWith('workbox-')) {
								return false;
							}
							if (clean.includes('fonts/Xiaolai') || clean.includes('Xiaolai/')) {
								return false;
							}
							if (localeChunkRe.test(clean) && !defaultLocaleChunkRe.test(clean)) {
								return false;
							}
							return true;
						});
						return { manifest: filtered };
					}],
					runtimeCaching: [
						{
							urlPattern: ({ url, sameOrigin }) =>
								sameOrigin && /\/fonts\/.*|.*\.(?:woff2?|ttf|eot|otf)$/.test(url.pathname),
							handler: 'CacheFirst',
							options: {
								cacheName: 'notepadxx-fonts-cache',
								expiration: {
									maxEntries: 300,
									maxAgeSeconds: 30 * 24 * 60 * 60, // 30 days
								},
								cacheableResponse: {
									statuses: [200],
								},
							},
						},
						{
							urlPattern: ({ url, sameOrigin }) =>
								sameOrigin && /\/assets\/.*-[A-Za-z0-9_-]{8,}\.js$/.test(url.pathname),
							handler: 'CacheFirst',
							options: {
								cacheName: 'notepadxx-auxiliary-assets',
								expiration: {
									maxEntries: 100,
									maxAgeSeconds: 30 * 24 * 60 * 60, // 30 days
								},
								cacheableResponse: {
									statuses: [200],
								},
							},
						},
					],
				},
				devOptions: {
					enabled: false,
					type: 'module'
				}
			})
	],
	resolve: {
		alias: {
			"@": path.resolve(__dirname, "./src"),
			'@excalidraw/excalidraw/index.css': process.env.VITEST
				? path.resolve(__dirname, './tests/setup/empty-css.ts')
				: path.resolve(__dirname, './node_modules/@excalidraw/excalidraw/dist/prod/index.css'),
			'@excalidraw/excalidraw': path.resolve(__dirname, './node_modules/@excalidraw/excalidraw/dist/prod/index.js'),
			'roughjs/bin/rough': path.resolve(__dirname, './node_modules/roughjs/bin/rough.js'),
			'roughjs/bin/generator': path.resolve(__dirname, './node_modules/roughjs/bin/generator.js'),
			buffer: browserBuffer,
		},
	},
	test: {
		include: ['tests/*.test.{ts,tsx}', 'tests/unit/**/*.test.{ts,tsx}', 'tests/integration/**/*.test.{ts,tsx}'],
		fileParallelism: false,
		setupFiles: ['./tests/setup/setup.ts'],
		server: {
			deps: {
				inline: [/@excalidraw/, /roughjs/],
			},
		},
	},
	build: {
		rollupOptions: {
			output: {
				manualChunks(id: string) {
					if (id.includes('preload-helper')) {
						return 'preload-helper';
					}
					if (id.includes('node_modules/react/') || id.includes('node_modules/react-dom/') || id.includes('node_modules/scheduler/')) {
						return 'vendor-react';
					}
					if (id.includes('node_modules/monaco-editor/')) {
						return 'vendor-monaco';
					}
					if (id.includes('node_modules/mermaid/') || id.includes('node_modules/@excalidraw/mermaid-to-excalidraw')) {
						return 'vendor-mermaid';
					}
					if (id.includes('node_modules/web-tree-sitter')) {
						return 'vendor-tree-sitter';
					}
					if (
						id.includes('node_modules/@radix-ui') ||
						id.includes('node_modules/lucide-react')
					) {
						return 'vendor-radix';
					}
					if (id.includes('node_modules/marked') || id.includes('node_modules/dompurify')) {
						return 'vendor-markdown';
					}
				},
			},
		},
	},
	server: {
		port: 5173,
		strictPort: true,
	},
	preview: {
		port: 5173,
		strictPort: true,
		host: '127.0.0.1',
		headers: {
			'Cache-Control': 'no-cache',
			'Service-Worker-Allowed': '/',
		},
	},
})
