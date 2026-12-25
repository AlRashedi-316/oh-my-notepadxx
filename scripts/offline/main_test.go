package main

import (
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func fixture(t *testing.T) (string, *os.Root) {
	t.Helper()
	dir := t.TempDir()
	files := map[string]string{
		"index.html":                       "<!doctype html><title>offline test</title>",
		"sw.js":                            "self.addEventListener('fetch', () => {})",
		"registerSW.js":                    "navigator.serviceWorker.register('/sw.js')",
		"workbox-12345678.js":              "/* runtime */",
		"assets/editor.worker-ABCDEFG1.js": "/* worker */",
		"assets/font-12345678.woff2":       "font",
		"assets/module-12345678.wasm":      "wasm",
		"assets/style-12345678.css":        "body {}",
		"assets/plain.mjs":                 "export default 1",
		"manifest.webmanifest":             "{}",
	}
	for name, body := range files {
		full := filepath.Join(dir, filepath.FromSlash(name))
		if err := os.MkdirAll(filepath.Dir(full), 0755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(full, []byte(body), 0644); err != nil {
			t.Fatal(err)
		}
	}
	root, err := os.OpenRoot(dir)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { root.Close() })
	return dir, root
}

func TestStaticBoundary(t *testing.T) {
	_, root := fixture(t)
	handler := staticHandler(root, address, "test-build")
	tests := []struct {
		name, url, host, accept, mode, origin, method string
		status                                        int
		mime, cache                                   string
	}{
		{name: "index", url: "/", status: 200, mime: "text/html; charset=utf-8", cache: "no-store"},
		{name: "navigation fallback", url: "/notes/example", accept: "text/html", mode: "navigate", status: 200, mime: "text/html; charset=utf-8", cache: "no-store"},
		{name: "no accept fallback", url: "/missing", status: 404},
		{name: "fetch is not navigation", url: "/missing", accept: "text/html", mode: "cors", status: 404},
		{name: "missing JS", url: "/assets/missing.js", accept: "text/html", status: 404},
		{name: "missing extensionless asset", url: "/assets/missing", accept: "text/html", status: 404},
		{name: "no listing", url: "/assets/", accept: "text/html", status: 404},
		{name: "traversal", url: "/../secret", status: 400},
		{name: "encoded traversal", url: "/%2e%2e/secret", status: 400},
		{name: "encoded separator", url: "/x%2f..%2fsecret", status: 400},
		{name: "Windows traversal", url: "/..%5csecret", status: 400},
		{name: "Windows drive", url: "/C:/secret", status: 400},
		{name: "null byte", url: "/secret%00.txt", status: 400},
		{name: "foreign host", url: "/", host: "evil.example:4173", status: 403},
		{name: "localhost not canonical", url: "/", host: "localhost:4173", status: 403},
		{name: "foreign origin", url: "/", origin: "https://evil.example", status: 403},
		{name: "POST", url: "/", method: "POST", status: 405},
		{name: "HEAD", url: "/", method: "HEAD", status: 200, mime: "text/html; charset=utf-8", cache: "no-store"},
		{name: "worker", url: "/assets/editor.worker-ABCDEFG1.js", status: 200, mime: "text/javascript; charset=utf-8", cache: "public, max-age=31536000, immutable"},
		{name: "font", url: "/assets/font-12345678.woff2", status: 200, mime: "font/woff2", cache: "public, max-age=31536000, immutable"},
		{name: "wasm", url: "/assets/module-12345678.wasm", status: 200, mime: "application/wasm", cache: "public, max-age=31536000, immutable"},
		{name: "CSS", url: "/assets/style-12345678.css", status: 200, mime: "text/css; charset=utf-8", cache: "public, max-age=31536000, immutable"},
		{name: "MJS", url: "/assets/plain.mjs", status: 200, mime: "text/javascript; charset=utf-8", cache: "no-cache"},
		{name: "manifest", url: "/manifest.webmanifest", status: 200, mime: "application/manifest+json", cache: "no-cache"},
		{name: "service worker", url: "/sw.js", status: 200, mime: "text/javascript; charset=utf-8", cache: "no-store"},
		{name: "registration", url: "/registerSW.js", status: 200, mime: "text/javascript; charset=utf-8", cache: "no-store"},
		{name: "workbox", url: "/workbox-12345678.js", status: 200, mime: "text/javascript; charset=utf-8", cache: "no-store"},
		{name: "identity", url: identityPath, status: 200, mime: "application/json", cache: "no-store"},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			method := test.method
			if method == "" {
				method = "GET"
			}
			req := httptest.NewRequest(method, "http://"+address+test.url, nil)
			if test.host != "" {
				req.Host = test.host
			}
			req.Header.Set("Accept", test.accept)
			req.Header.Set("Sec-Fetch-Mode", test.mode)
			req.Header.Set("Origin", test.origin)
			recorder := httptest.NewRecorder()
			handler.ServeHTTP(recorder, req)
			if recorder.Code != test.status {
				t.Fatalf("status %d, want %d: %s", recorder.Code, test.status, recorder.Body.String())
			}
			if test.mime != "" && recorder.Header().Get("Content-Type") != test.mime {
				t.Fatalf("MIME: %s", recorder.Header().Get("Content-Type"))
			}
			if test.cache != "" && recorder.Header().Get("Cache-Control") != test.cache {
				t.Fatalf("cache: %s", recorder.Header().Get("Cache-Control"))
			}
			if recorder.Header().Get("X-Content-Type-Options") != "nosniff" {
				t.Fatal("missing nosniff")
			}
			if test.url == "/sw.js" && recorder.Header().Get("Service-Worker-Allowed") != "/" {
				t.Fatal("worker scope")
			}
			if method == "HEAD" && recorder.Body.Len() != 0 {
				t.Fatal("HEAD body")
			}
		})
	}
}

func TestSymlinkConfinement(t *testing.T) {
	dir, root := fixture(t)
	outside := filepath.Join(t.TempDir(), "secret.txt")
	if err := os.WriteFile(outside, []byte("PRIVATE"), 0644); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, filepath.Join(dir, "escape.txt")); err != nil {
		t.Skipf("symlinks unavailable: %v", err)
	}
	req := httptest.NewRequest("GET", origin+"escape.txt", nil)
	recorder := httptest.NewRecorder()
	staticHandler(root, address, "test").ServeHTTP(recorder, req)
	if recorder.Code != 404 || strings.Contains(recorder.Body.String(), "PRIVATE") {
		t.Fatal("symlink escaped root")
	}
	if _, err := appDigest(dir); err == nil {
		t.Fatal("packaged symlink accepted")
	}
}

func TestDigestChangesWithBytesAndNames(t *testing.T) {
	dir, _ := fixture(t)
	before, err := appDigest(dir)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "index.html"), []byte("changed"), 0644); err != nil {
		t.Fatal(err)
	}
	after, err := appDigest(dir)
	if err != nil {
		t.Fatal(err)
	}
	if before == after || len(after) != 64 {
		t.Fatal("digest did not track bytes")
	}
	if err := os.Rename(filepath.Join(dir, "index.html"), filepath.Join(dir, "renamed.html")); err != nil {
		t.Fatal(err)
	}
	renamed, err := appDigest(dir)
	if err != nil {
		t.Fatal(err)
	}
	if renamed == after {
		t.Fatal("digest did not track paths")
	}
}

func TestDigestMatchesPackagerFormat(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "index.html"), []byte("test"), 0644); err != nil {
		t.Fatal(err)
	}
	got, err := appDigest(dir)
	if err != nil {
		t.Fatal(err)
	}
	// Same known vector checked by the Python packager's self-test.
	if got != "eab14a08ce20ea27b0732def1b56b8697c2579f597160ed946f0b02c0b5ce009" {
		t.Fatalf("digest format mismatch: %s", got)
	}
}

func TestFreshListenerIsLoopback(t *testing.T) {
	listener, reused, err := listenOrReuse("127.0.0.1:0", "test")
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()
	if reused || !strings.HasPrefix(listener.Addr().String(), "127.0.0.1:") {
		t.Fatalf("unexpected listener: %v", listener.Addr())
	}
}

func TestPortReuseAndConflict(t *testing.T) {
	_, root := fixture(t)
	server := httptest.NewUnstartedServer(nil)
	host := server.Listener.Addr().String()
	server.Config.Handler = staticHandler(root, host, "same")
	server.Start()
	defer server.Close()
	listener, reused, err := listenOrReuse(host, "same")
	if err != nil || !reused || listener != nil {
		t.Fatalf("same build not reused: %v", err)
	}
	if _, _, err := listenOrReuse(host, "other"); err == nil || !strings.Contains(err.Error(), "Stop the process") {
		t.Fatal("different build not actionable conflict")
	}
	foreign := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { fmt.Fprint(w, "not our app") }))
	defer foreign.Close()
	if _, _, err := listenOrReuse(foreign.Listener.Addr().String(), "same"); err == nil {
		t.Fatal("foreign server reused")
	}
}

func TestIdentityCannotRedirectOrTrail(t *testing.T) {
	for _, body := range []string{
		`{"app":"oh-my-notepadxx-offline","protocol":1,"build":"same"} {}`,
		`{"app":"oh-my-notepadxx-offline","protocol":1,"build":"same","extra":true}`,
		`{"app":"wrong","protocol":1,"build":"same"}`,
	} {
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			fmt.Fprint(w, body)
		}))
		if err := verifyExisting(server.URL, "same"); err == nil {
			t.Error("bad identity accepted")
		}
		server.Close()
	}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { http.Redirect(w, r, "/", 302) }))
	defer server.Close()
	if err := verifyExisting(server.URL, "same"); err == nil {
		t.Fatal("redirect accepted")
	}
}

func TestBrowserArguments(t *testing.T) {
	for platform, want := range map[string]string{"windows": "rundll32.exe", "linux": "xdg-open", "darwin": "open"} {
		command, args := browserCommand(platform, origin)
		if command != want || args[len(args)-1] != origin {
			t.Fatalf("%s: %s %v", platform, command, args)
		}
		if platform == "windows" && (len(args) != 2 || args[0] != "url.dll,FileProtocolHandler") {
			t.Fatal("Windows argv")
		}
	}
}

func TestHTTPFunctionalEphemeral(t *testing.T) {
	_, root := fixture(t)
	server := httptest.NewUnstartedServer(nil)
	host := server.Listener.Addr().String()
	if !strings.HasPrefix(host, "127.0.0.1:") || host == address {
		t.Fatalf("test must use an isolated ephemeral loopback port: %s", host)
	}
	server.Config.Handler = staticHandler(root, host, "functional")
	server.Start()
	defer server.Close()
	for _, item := range []struct{ path, body, mime, cache string }{
		{"/", "offline test", "text/html; charset=utf-8", "no-store"},
		{"/sw.js", "addEventListener", "text/javascript; charset=utf-8", "no-store"},
		{"/assets/module-12345678.wasm", "wasm", "application/wasm", "public, max-age=31536000, immutable"},
		{"/assets/font-12345678.woff2", "font", "font/woff2", "public, max-age=31536000, immutable"},
	} {
		response, err := server.Client().Get(server.URL + item.path)
		if err != nil {
			t.Fatal(err)
		}
		body, err := io.ReadAll(response.Body)
		response.Body.Close()
		if err != nil || response.StatusCode != 200 || !strings.Contains(string(body), item.body) || response.Header.Get("Content-Type") != item.mime || response.Header.Get("Cache-Control") != item.cache {
			t.Fatalf("functional GET %s: %s %q %v", item.path, response.Status, body, err)
		}
	}
	if err := verifyExisting(server.URL, "functional"); err != nil {
		t.Fatal(err)
	}
	req, err := http.NewRequest("GET", server.URL+"/", nil)
	if err != nil {
		t.Fatal(err)
	}
	req.Host = "foreign.example:4173"
	response, err := server.Client().Do(req)
	if err != nil {
		t.Fatal(err)
	}
	response.Body.Close()
	if response.StatusCode != http.StatusForbidden {
		t.Fatal("real HTTP request bypassed Host validation")
	}
}
