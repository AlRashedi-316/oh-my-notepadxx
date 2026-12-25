// Offline launcher: standard library only; no runtime installation or network setup.
package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"log"
	"mime"
	"net"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"path"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strings"
	"syscall"
	"time"
)

const origin = "http://127.0.0.1:4173/"
const address = "127.0.0.1:4173"
const identityPath = "/__notepadxx_offline_identity"

// Supplied by the packager; development executables cannot masquerade as releases.
var buildID = "development"

type identity struct {
	App      string `json:"app"`
	Protocol int    `json:"protocol"`
	Build    string `json:"build"`
}

func expectedIdentity(build string) identity {
	return identity{App: "oh-my-notepadxx-offline", Protocol: 1, Build: build}
}

// Verify actual app bytes, not just an editable manifest next to the executable.
func appDigest(dir string) (string, error) {
	var names []string
	err := filepath.WalkDir(dir, func(name string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if entry.Type()&os.ModeSymlink != 0 {
			return fmt.Errorf("app symlinks are not supported: %s", name)
		}
		if !entry.IsDir() {
			if !entry.Type().IsRegular() {
				return fmt.Errorf("not a regular app file: %s", name)
			}
			rel, err := filepath.Rel(dir, name)
			if err != nil {
				return err
			}
			names = append(names, filepath.ToSlash(rel))
		}
		return nil
	})
	if err != nil {
		return "", err
	}
	sort.Strings(names)
	root, err := os.OpenRoot(dir)
	if err != nil {
		return "", err
	}
	defer root.Close()
	digest := sha256.New()
	for _, name := range names {
		file, err := root.Open(name)
		if err != nil {
			return "", err
		}
		hash := sha256.New()
		_, err = io.Copy(hash, file)
		file.Close()
		if err != nil {
			return "", err
		}
		fmt.Fprintf(digest, "%s\x00%x\n", name, hash.Sum(nil))
	}
	return hex.EncodeToString(digest.Sum(nil)), nil
}

var hashedAsset = regexp.MustCompile(`^assets/.+-[A-Za-z0-9_-]{8,}\.[A-Za-z0-9]+$`)

func contentType(name string) string {
	switch strings.ToLower(path.Ext(name)) {
	case ".html":
		return "text/html; charset=utf-8"
	case ".js", ".mjs":
		return "text/javascript; charset=utf-8"
	case ".css":
		return "text/css; charset=utf-8"
	case ".json", ".map":
		return "application/json"
	case ".webmanifest":
		return "application/manifest+json"
	case ".wasm":
		return "application/wasm"
	case ".woff":
		return "font/woff"
	case ".woff2":
		return "font/woff2"
	case ".ttf":
		return "font/ttf"
	case ".otf":
		return "font/otf"
	case ".svg":
		return "image/svg+xml"
	case ".png":
		return "image/png"
	case ".webp":
		return "image/webp"
	case ".jpg", ".jpeg":
		return "image/jpeg"
	case ".gif":
		return "image/gif"
	case ".ico":
		return "image/x-icon"
	case ".txt":
		return "text/plain; charset=utf-8"
	default:
		return "application/octet-stream"
	}
}

func staticHandler(root *os.Root, host, build string) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		if r.Host != host {
			http.Error(w, "Use the exact loopback URL printed by the launcher.", http.StatusForbidden)
			return
		}
		if value := r.Header.Get("Origin"); value != "" && value != "http://"+host {
			http.Error(w, "Cross-origin requests are not allowed.", http.StatusForbidden)
			return
		}
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			w.Header().Set("Allow", "GET, HEAD")
			http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
			return
		}
		if r.URL.Path == identityPath {
			w.Header().Set("Content-Type", "application/json")
			if r.Method == http.MethodGet {
				if err := json.NewEncoder(w).Encode(expectedIdentity(build)); err != nil {
					log.Printf("identity encode error: %v", err)
				}
			}
			return
		}
		// URL.Path is decoded by net/http: reject rather than normalize traversal.
		p := r.URL.Path
		if !strings.HasPrefix(p, "/") || strings.ContainsAny(p, "\\\x00") {
			http.Error(w, "Invalid path", http.StatusBadRequest)
			return
		}
		for _, segment := range strings.Split(p, "/") {
			if segment == "." || segment == ".." || strings.Contains(segment, ":") {
				http.Error(w, "Invalid path", http.StatusBadRequest)
				return
			}
		}
		name := strings.TrimPrefix(p, "/")
		if name == "" {
			name = "index.html"
		}
		file, err := root.Open(name)
		if errors.Is(err, fs.ErrNotExist) && path.Ext(name) == "" && !strings.HasPrefix(name, "assets/") && strings.Contains(r.Header.Get("Accept"), "text/html") && (r.Header.Get("Sec-Fetch-Mode") == "" || r.Header.Get("Sec-Fetch-Mode") == "navigate") {
			name = "index.html"
			file, err = root.Open(name)
		}
		if err != nil {
			http.NotFound(w, r)
			return
		}
		defer file.Close()
		stat, err := file.Stat()
		if err != nil || !stat.Mode().IsRegular() {
			http.NotFound(w, r)
			return
		}
		ctype := contentType(name)
		w.Header().Set("Content-Type", ctype)
		if ctype == "text/html; charset=utf-8" {
			w.Header().Set("X-Frame-Options", "DENY")
			w.Header().Set("Referrer-Policy", "strict-origin-when-cross-origin")
			w.Header().Set("Content-Security-Policy", "frame-ancestors 'none'; object-src 'none'; base-uri 'self';")
		}
		if ctype == "text/html; charset=utf-8" || name == "sw.js" || name == "registerSW.js" || strings.HasPrefix(name, "workbox-") {
			w.Header().Set("Cache-Control", "no-store")
		} else if hashedAsset.MatchString(name) {
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		} else {
			w.Header().Set("Cache-Control", "no-cache")
		}
		if name == "sw.js" {
			w.Header().Set("Service-Worker-Allowed", "/")
		}
		http.ServeContent(w, r, name, stat.ModTime(), file)
	})
}

func verifyExisting(url, build string) error {
	client := &http.Client{
		Timeout:       2 * time.Second,
		Transport:     &http.Transport{Proxy: nil, DisableKeepAlives: true},
		CheckRedirect: func(*http.Request, []*http.Request) error { return errors.New("identity redirects are forbidden") },
	}
	response, err := client.Get(strings.TrimSuffix(url, "/") + identityPath)
	if err != nil {
		return err
	}
	defer response.Body.Close()
	mediaType, _, err := mime.ParseMediaType(response.Header.Get("Content-Type"))
	if err != nil || response.StatusCode != http.StatusOK || mediaType != "application/json" {
		return errors.New("not a launcher identity endpoint")
	}
	var got identity
	decoder := json.NewDecoder(io.LimitReader(response.Body, 4096))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&got); err != nil {
		return err
	}
	if got != expectedIdentity(build) {
		return errors.New("different application or build identity")
	}
	if err := decoder.Decode(new(any)); err != io.EOF {
		return errors.New("unexpected trailing identity data")
	}
	return nil
}

// Called with loopback addresses only. Never fall back to a different origin.
func listenOrReuse(addr, build string) (net.Listener, bool, error) {
	listener, err := net.Listen("tcp4", addr)
	if err == nil {
		return listener, false, nil
	}
	if check := verifyExisting("http://"+addr, build); check == nil {
		return nil, true, nil
	}
	return nil, false, fmt.Errorf("cannot use http://%s/: %w. Stop the process using this port (possibly another build or Vite preview), then retry; do not change ports or hosts because that changes your notes' storage origin", addr, err)
}

func browserCommand(platform, url string) (string, []string) {
	switch platform {
	case "windows":
		return "rundll32.exe", []string{"url.dll,FileProtocolHandler", url}
	case "darwin":
		return "open", []string{url}
	default:
		return "xdg-open", []string{url}
	}
}

func openBrowser() {
	command, args := browserCommand(runtime.GOOS, origin)
	cmd := exec.Command(command, args...)
	if err := cmd.Start(); err != nil {
		log.Printf("Browser could not open: %v. Open %s manually.", err, origin)
		return
	}
	go func() {
		if err := cmd.Wait(); err != nil {
			log.Printf("Browser opener failed: %v. Open %s manually.", err, origin)
		}
	}()
}

func run() error {
	noOpen := flag.Bool("no-open", false, "Do not open the default browser")
	flag.Parse()
	if flag.NArg() != 0 {
		return errors.New("usage: notepadxx-offline [--no-open]")
	}
	executable, err := os.Executable()
	if err != nil {
		return err
	}
	executable, err = filepath.EvalSymlinks(executable)
	if err != nil {
		return err
	}
	app := filepath.Join(filepath.Dir(executable), "app")
	digest, err := appDigest(app)
	if err != nil {
		return fmt.Errorf("cannot read packaged app beside executable: %w", err)
	}
	if buildID == "development" || digest != buildID {
		return errors.New("app bytes do not match this packaged launcher; extract the complete archive into a new folder")
	}
	root, err := os.OpenRoot(app)
	if err != nil {
		return err
	}
	defer root.Close()
	listener, reused, err := listenOrReuse(address, buildID)
	if err != nil {
		return err
	}
	if reused {
		fmt.Printf("Same app/build is already running at %s\nStop it in its original terminal with Ctrl+C.\n", origin)
		if !*noOpen {
			openBrowser()
		}
		return nil
	}
	server := &http.Server{Handler: staticHandler(root, address, buildID), ReadHeaderTimeout: 5 * time.Second, IdleTimeout: 30 * time.Second, MaxHeaderBytes: 32 * 1024}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	fmt.Printf("Oh My NotepadXX offline build %s\n%s\nKeep this terminal open. Stop the server with Ctrl+C.\n", buildID, origin)
	go func() {
		<-ctx.Done()
		shutdown, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if err := server.Shutdown(shutdown); err != nil {
			log.Printf("shutdown error: %v", err)
		}
	}()
	if !*noOpen {
		openBrowser()
	}
	err = server.Serve(listener)
	if errors.Is(err, http.ErrServerClosed) {
		return nil
	}
	return err
}

func main() {
	if err := run(); err != nil {
		log.Print(err)
		os.Exit(1)
	}
}
