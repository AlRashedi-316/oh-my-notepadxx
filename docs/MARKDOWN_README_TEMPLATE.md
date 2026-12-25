# Complete Markdown Reference & Software README Template

A standalone, practical guide for learning Markdown from scratch and building consistent software documentation. Each syntax section gives a short explanation, copyable Markdown source, and the rendered result directly below it. Section 9 provides a copy-ready software README template with all 19 standard sections.

## Contents

1. [Headings](#1-headings)
2. [Text Formatting](#2-text-formatting)
3. [Lists](#3-lists)
4. [Links and Images](#4-links-and-images)
5. [Code Formatting](#5-code-formatting)
6. [Tables](#6-tables)
7. [Blockquotes](#7-blockquotes)
8. [Additional Markdown Features](#8-additional-markdown-features)
9. [Complete Software README Template](#9-complete-software-readme-template)

---

## 1. Headings

Markdown supports 6 heading levels using `#` symbols at the start of a line, followed by a space. **Fewer `#` symbols produce larger, higher-level headings; more `#` symbols produce smaller, lower-level headings.** Use `#` once for the document title, `##` for major sections, and `###` through `######` for nested subsections.

### Copyable Source

````markdown
# Heading 1 (Largest — Page Title)
## Heading 2 (Major Section)
### Heading 3 (Subsection)
#### Heading 4 (Sub-subsection)
##### Heading 5 (Minor Heading)
###### Heading 6 (Smallest Heading)
````

### Rendered Appearance

# Heading 1 (Largest — Page Title)
## Heading 2 (Major Section)
### Heading 3 (Subsection)
#### Heading 4 (Sub-subsection)
##### Heading 5 (Minor Heading)
###### Heading 6 (Smallest Heading)

---

## 2. Text Formatting

Inline markers emphasize words, while blank lines, trailing spaces, `<br>`, and `---` control paragraph spacing and visual breaks.

### 2.1 Emphasis and Strikethrough

Wrap text in asterisks (`*`) for emphasis or double tildes (`~~`) for strikethrough (a GitHub Flavored Markdown extension).

#### Copyable Source

````markdown
This word is **bold**.
This word is *italic*.
This phrase is ***bold and italic***.
This text has ~~strikethrough~~.
````

#### Rendered Appearance

This word is **bold**.  
This word is *italic*.  
This phrase is ***bold and italic***.  
This text has ~~strikethrough~~.

### 2.2 Paragraphs, Line Breaks, and Horizontal Separators

Leave an empty line between two blocks of text to create separate paragraphs. To force a line break inside the same paragraph without starting a new paragraph, add two trailing spaces at the end of a line or insert `<br>`. Use three hyphens (`---`) on their own line (with blank lines around them) to draw a horizontal rule.

#### Copyable Source

````markdown
This is the first paragraph. It stays grouped together until a blank line appears.

This is the second paragraph.  
This line follows a two-space soft line break.

This line uses an explicit tag.<br>This line starts directly underneath it.

---

Text after a horizontal separator.
````

#### Rendered Appearance

This is the first paragraph. It stays grouped together until a blank line appears.

This is the second paragraph.  
This line follows a two-space soft line break.

This line uses an explicit tag.<br>This line starts directly underneath it.

---

Text after a horizontal separator.

---

## 3. Lists

Markdown supports bulleted (unordered) lists, numbered (ordered) lists, nested sub-items, task checkboxes, and mixed list combinations.

### 3.1 Unordered Lists

Start items with `-`, `*`, or `+` followed by a space. Pick one marker (commonly `-`) and use it consistently within the same list.

#### Copyable Source

````markdown
- First item using hyphen
- Second item using hyphen

* Item using asterisk
+ Item using plus
````

#### Rendered Appearance

- First item using hyphen
- Second item using hyphen

* Item using asterisk
+ Item using plus

### 3.2 Ordered Lists

Start items with a number followed by a period and a space (`1.`, `2.`, `3.`).

#### Copyable Source

````markdown
1. Install dependencies
2. Build the application
3. Run the test suite
````

#### Rendered Appearance

1. Install dependencies
2. Build the application
3. Run the test suite

### 3.3 Nested and Mixed Lists

Indent sub-items by 2 to 4 spaces (or align with the parent text) to nest unordered lists, ordered lists, or both inside one another.

#### Copyable Source

````markdown
- Unordered parent item
  - Nested unordered child
    - Deeply nested item
  1. Ordered step inside an unordered list
  2. Second ordered step
- Second parent item

1. Ordered parent step
   - Unordered note under step 1
   - Another note under step 1
2. Ordered second step
   1. Sub-step 2.1
   2. Sub-step 2.2
````

#### Rendered Appearance

- Unordered parent item
  - Nested unordered child
    - Deeply nested item
  1. Ordered step inside an unordered list
  2. Second ordered step
- Second parent item

1. Ordered parent step
   - Unordered note under step 1
   - Another note under step 1
2. Ordered second step
   1. Sub-step 2.1
   2. Sub-step 2.2

### 3.4 Task Lists (Checkboxes)

Task lists use `- [ ]` for incomplete items and `- [x]` for completed items (GitHub Flavored Markdown).

#### Copyable Source

````markdown
- [x] Set up local repository
- [x] Run unit tests
- [ ] Update release notes
````

#### Rendered Appearance

- [x] Set up local repository
- [x] Run unit tests
- [ ] Update release notes

---

## 4. Links and Images

Links connect to external pages or repository files, while images embed visual previews.

### 4.1 Hyperlinks, Descriptive Links, and Reference Links

- **Standard hyperlink**: `[link text](url)`
- **Descriptive links for accessibility**: Screen readers often list links out of context. Write specific labels such as `[Download the v1.3.1 release archive](https://example.com/releases/v1.3.1)` instead of vague labels like `[click here](https://example.com/releases/v1.3.1)`.
- **Reference-style links**: Keep long URLs out of prose by assigning an identifier `[label][ref]` and defining `[ref]: url` at the bottom of the section or document.

#### Copyable Source

````markdown
Standard link: [Example Documentation](https://example.com/docs)

Descriptive link (accessible): Read the [Keyboard Shortcuts Reference](https://example.com/docs/shortcuts) before customizing keybindings.

Avoid vague links like: ~~[click here](https://example.com/docs/shortcuts)~~.

Reference-style link: Check the [Architecture Overview][arch-guide] and [Release Notes][release-page] for details.

[arch-guide]: https://example.com/docs/architecture
[release-page]: https://example.com/releases
````

#### Rendered Appearance

Standard link: [Example Documentation](https://example.com/docs)

Descriptive link (accessible): Read the [Keyboard Shortcuts Reference](https://example.com/docs/shortcuts) before customizing keybindings.

Avoid vague links like: ~~[click here](https://example.com/docs/shortcuts)~~.

Reference-style link: Check the [Architecture Overview][arch-guide] and [Release Notes][release-page] for details.

[arch-guide]: https://example.com/docs/architecture
[release-page]: https://example.com/releases

### 4.2 Images, Alternative Text, and Clickable Images

Images follow the same syntax as links with a leading `!`: `![alt text](image-url)`.

- **Why alternative text (`alt`) matters**: Alt text is read aloud by screen readers, displayed when an image fails to load offline or on slow networks, and indexed by search engines. Describe what the image shows (for example, `"Split-pane editor showing Markdown source on the left and live preview on the right"`), or leave `alt=""` empty only for purely decorative graphics.
- **Clickable images**: Wrap an image inside a standard link: `[![alt text](image-url)](target-url)`.

#### Copyable Source

````markdown
Standard image with descriptive alt text:
![Main application window showing split editor and preview](https://example.com/assets/app-preview.png)

Clickable image linking to a larger screenshot or demo:
[![Watch the editor workflow walkthrough](https://example.com/assets/demo-thumbnail.png)](https://example.com/demo)
````

#### Rendered Appearance

Standard image with descriptive alt text:  
![Main application window showing split editor and preview](https://example.com/assets/app-preview.png)

Clickable image linking to a larger screenshot or demo:  
[![Watch the editor workflow walkthrough](https://example.com/assets/demo-thumbnail.png)](https://example.com/demo)

---

## 5. Code Formatting

Use inline code for short identifiers inside sentences, single-line fenced blocks for quick commands, and language-tagged multiline fenced blocks for syntax highlighting. When documenting Markdown that itself contains triple-backtick fences (```` ``` ````), wrap the outer example in four backticks (````` ```` `````).

### 5.1 Inline Code and Single-Line Fenced Code

#### Copyable Source

````markdown
Run `cargo test --workspace` to verify all crates, or edit `src/main.ts`.

```bash
pnpm run build
```
````

#### Rendered Appearance

Run `cargo test --workspace` to verify all crates, or edit `src/main.ts`.

```bash
pnpm run build
```

### 5.2 Multiline Fenced Code Blocks (8 Languages)

Add a language identifier immediately after the opening three backticks so renderers apply syntax highlighting.

#### 1. Rust (`rust`)

**Copyable Source:**

````markdown
```rust
use std::path::PathBuf;

pub fn format_tab_title(path: Option<&PathBuf>, dirty: bool) -> String {
    let name = path
        .and_then(|p| p.file_name())
        .and_then(|n| n.to_str())
        .unwrap_or("Untitled");
    if dirty { format!("{name} *") } else { name.to_string() }
}
```
````

**Rendered Appearance:**

```rust
use std::path::PathBuf;

pub fn format_tab_title(path: Option<&PathBuf>, dirty: bool) -> String {
    let name = path
        .and_then(|p| p.file_name())
        .and_then(|n| n.to_str())
        .unwrap_or("Untitled");
    if dirty { format!("{name} *") } else { name.to_string() }
}
```

#### 2. Python (`python`)

**Copyable Source:**

````markdown
```python
from pathlib import Path

def count_non_empty_lines(file_path: Path) -> int:
    with file_path.open("r", encoding="utf-8") as handle:
        return sum(1 for line in handle if line.strip())

if __name__ == "__main__":
    print(count_non_empty_lines(Path("notes.md")))
```
````

**Rendered Appearance:**

```python
from pathlib import Path

def count_non_empty_lines(file_path: Path) -> int:
    with file_path.open("r", encoding="utf-8") as handle:
        return sum(1 for line in handle if line.strip())

if __name__ == "__main__":
    print(count_non_empty_lines(Path("notes.md")))
```

#### 3. JavaScript (`javascript`)

**Copyable Source:**

````markdown
```javascript
export function normalizeLineEndings(text, target = '\n') {
  if (typeof text !== 'string') {
    throw new TypeError('Expected string input');
  }
  return text.replace(/\r\n|\r|\n/g, target);
}
```
````

**Rendered Appearance:**

```javascript
export function normalizeLineEndings(text, target = '\n') {
  if (typeof text !== 'string') {
    throw new TypeError('Expected string input');
  }
  return text.replace(/\r\n|\r|\n/g, target);
}
```

#### 4. TypeScript (`typescript`)

**Copyable Source:**

````markdown
```typescript
export interface TabDocument {
  id: string;
  title: string;
  isDirty: boolean;
  lineEnding: 'LF' | 'CRLF';
}

export function getDirtyTabCount(tabs: readonly TabDocument[]): number {
  return tabs.filter((tab) => tab.isDirty).length;
}
```
````

**Rendered Appearance:**

```typescript
export interface TabDocument {
  id: string;
  title: string;
  isDirty: boolean;
  lineEnding: 'LF' | 'CRLF';
}

export function getDirtyTabCount(tabs: readonly TabDocument[]): number {
  return tabs.filter((tab) => tab.isDirty).length;
}
```

#### 5. HTML (`html`)

**Copyable Source:**

````markdown
```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Preview Document</title>
  </head>
  <body>
    <main>
      <h1>Offline Preview</h1>
      <p>Rendered inside a sandboxed container.</p>
    </main>
  </body>
</html>
```
````

**Rendered Appearance:**

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Preview Document</title>
  </head>
  <body>
    <main>
      <h1>Offline Preview</h1>
      <p>Rendered inside a sandboxed container.</p>
    </main>
  </body>
</html>
```

#### 6. JSON (`json`)

**Copyable Source:**

````markdown
```json
{
  "name": "example-editor",
  "version": "1.0.0",
  "editor": {
    "wordWrap": true,
    "tabSize": 2,
    "lineNumbers": "on"
  }
}
```
````

**Rendered Appearance:**

```json
{
  "name": "example-editor",
  "version": "1.0.0",
  "editor": {
    "wordWrap": true,
    "tabSize": 2,
    "lineNumbers": "on"
  }
}
```

#### 7. Bash (`bash`)

**Copyable Source:**

````markdown
```bash
#!/usr/bin/env bash
set -euo pipefail

pnpm install --frozen-lockfile
pnpm test
pnpm run build
```
````

**Rendered Appearance:**

```bash
#!/usr/bin/env bash
set -euo pipefail

pnpm install --frozen-lockfile
pnpm test
pnpm run build
```

#### 8. SQL (`sql`)

**Copyable Source:**

````markdown
```sql
SELECT
  file_id,
  file_name,
  updated_at
FROM workspace_documents
WHERE is_archived = FALSE
ORDER BY updated_at DESC
LIMIT 25;
```
````

**Rendered Appearance:**

```sql
SELECT
  file_id,
  file_name,
  updated_at
FROM workspace_documents
WHERE is_archived = FALSE
ORDER BY updated_at DESC
LIMIT 25;
```

---

## 6. Tables

Tables (GitHub Flavored Markdown) use pipes (`|`) to separate columns and hyphens (`-`) in the second row to define headers. Control column alignment with colons: `:---` (left), `:---:` (center), and `---:` (right).

### 6.1 Basic Two-Column Table

#### Copyable Source

````markdown
| Feature | Support |
| --- | --- |
| Offline mode | Yes |
| Split panes | Yes |
````

#### Rendered Appearance

| Feature | Support |
| --- | --- |
| Offline mode | Yes |
| Split panes | Yes |

### 6.2 Multi-Column Table with Alignment and Status

#### Copyable Source

````markdown
| Component | Owner | Latency (ms) | Status |
| :--- | :---: | ---: | :--- |
| Rope Buffer Worker | Core Team | 4.2 | Passing |
| Offline Asset Cache | Platform | 12.8 | Passing |
| Search Regex Engine | Core Team | 18.5 | In Review |
| Cloud Sync Adapter | Future | 0.0 | Planned |
````

#### Rendered Appearance

| Component | Owner | Latency (ms) | Status |
| :--- | :---: | ---: | :--- |
| Rope Buffer Worker | Core Team | 4.2 | Passing |
| Offline Asset Cache | Platform | 12.8 | Passing |
| Search Regex Engine | Core Team | 18.5 | In Review |
| Cloud Sync Adapter | Future | 0.0 | Planned |

---

## 7. Blockquotes

Prefix lines with `>` to quote external text, call out notes, or nest replies. Include a `>` on blank lines between paragraphs to keep multiple paragraphs inside the same blockquote.

### Copyable Source

````markdown
> A basic single-line blockquote.

> First paragraph inside a multi-paragraph blockquote.
>
> Second paragraph inside the same blockquote.

> Outer quote level.
> > Nested quote level inside the outer quote.
````

### Rendered Appearance

> A basic single-line blockquote.

> First paragraph inside a multi-paragraph blockquote.
>
> Second paragraph inside the same blockquote.

> Outer quote level.
> > Nested quote level inside the outer quote.

---

## 8. Additional Markdown Features

Not every Markdown parser supports the same features. Know whether a feature belongs to **Standard Markdown (CommonMark)**, **GitHub Flavored Markdown (GFM)**, or a **Renderer-specific extension** before relying on it in portable READMEs.

### Compatibility Summary

| Feature | Specification Tier | Portability Notes |
| :--- | :--- | :--- |
| Escaped characters (`\*`, `\#`) | **Standard Markdown (CommonMark)** | Works in virtually every Markdown parser |
| Angle-bracket autolinks (`<https://...>`) | **Standard Markdown (CommonMark)** | Standard across all CommonMark-compliant renderers |
| Raw inline/block HTML (`<kbd>`, `<details>`) | **Standard Markdown (CommonMark)** + GFM sanitization | CommonMark passes HTML through; GitHub/web renderers strip unsafe tags (`<script>`, `<iframe>`, `onload=`) |
| Bare URL autolinks (`https://...`) | **GitHub Flavored Markdown (GFM)** | Not converted to links by strict CommonMark without `<...>` |
| Footnotes (`[^1]`) | **GitHub Flavored Markdown (GFM)** / Extension | Supported on GitHub and many static site generators; absent in strict CommonMark |
| Emoji shortcodes (`:rocket:`) | **GitHub Flavored Markdown (GFM)** / Extension | GitHub translates shortcodes; plain Unicode (`🚀`) works everywhere without parser support |
| Math (`$...$`, `$$...$$`) | **Renderer-specific extension** (also supported on GitHub) | Requires KaTeX, MathJax, or GitHub math rendering |
| Mermaid diagrams (` ```mermaid `) | **Renderer-specific extension** (also supported on GitHub) | Requires Mermaid JS or a renderer with built-in Mermaid support |
| Definition lists (`Term` / `: Definition`) | **Renderer-specific extension** | Supported by Pandoc, Markdown-it plugins, and PHP Markdown Extra; **not** rendered as `<dl>` on GitHub |

### 8.1 Mathematical Expressions (Renderer Extension / GitHub Math)

Use single dollar signs (`$...$`) for inline math and double dollar signs (`$$...$$`) for centered display equations when targeting KaTeX, MathJax, or GitHub.

#### Copyable Source

````markdown
Inline complexity: the binary search lookup runs in $O(\log n)$ time.

$$
\text{FNV1a}(x) = \bigoplus_{i=0}^{k-1} \left( x_i \right) \times 16777619 \pmod{2^{32}}
$$
````

#### Rendered Appearance

Inline complexity: the binary search lookup runs in $O(\log n)$ time.

$$
\text{FNV1a}(x) = \bigoplus_{i=0}^{k-1} \left( x_i \right) \times 16777619 \pmod{2^{32}}
$$

### 8.2 Footnotes (GFM / Extension)

Place `[^1]` inline and define `[^1]: ...` anywhere else in the document. Renderers collect and number definitions automatically.

#### Copyable Source

````markdown
Large files load through memory-mapped chunks to keep startup memory low.[^1]

[^1]: Verified on Linux `x86_64` using 64 KB streaming read windows.
````

#### Rendered Appearance

Large files load through memory-mapped chunks to keep startup memory low.[^1]

[^1]: Verified on Linux `x86_64` using 64 KB streaming read windows.

### 8.3 Supported HTML Elements (CommonMark Raw HTML + GFM Sanitization)

CommonMark allows raw HTML, and GFM sanitizes it to a safe allowlist such as `<kbd>`, `<sub>`, `<sup>`, `<br>`, `<details>`, `<summary>`, and `<img src="..." width="...">`. Unsafe elements (`<script>`, `<style>`, `<iframe>`, `onclick=...`) are stripped by web renderers.

#### Copyable Source

````markdown
Press <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>P</kbd> to open the command palette.

Water formula: H<sub>2</sub>O, and complexity bound: 2<sup>32</sup>.

Line one.<br>Line two.

<img src="https://example.com/assets/logo.png" alt="Project logo" width="120" />
````

#### Rendered Appearance

Press <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>P</kbd> to open the command palette.

Water formula: H<sub>2</sub>O, and complexity bound: 2<sup>32</sup>.

Line one.<br>Line two.

<img src="https://example.com/assets/logo.png" alt="Project logo" width="120" />

### 8.4 Escaped Markdown Characters (Standard Markdown / CommonMark)

Precede special punctuation with a backslash (`\`) to print the literal character instead of formatting.

#### Copyable Source

````markdown
Literal asterisk: \*not italic\*
Literal heading symbol: \# Not a heading
Literal backtick: \`not inline code\`
Literal brackets: \[not a link\]
Literal backslash: \\
````

#### Rendered Appearance

Literal asterisk: \*not italic\*  
Literal heading symbol: \# Not a heading  
Literal backtick: \`not inline code\`  
Literal brackets: \[not a link\]  
Literal backslash: \\

### 8.5 Automatic Links (CommonMark `<url>` vs GFM Bare URLs)

Wrap a URL in angle brackets (`<https://example.com>`) for guaranteed autolinking in Standard Markdown (CommonMark). GFM also autolinks bare URLs like `https://example.com`.

#### Copyable Source

````markdown
CommonMark-safe autolink: <https://example.com/docs>

GFM bare URL autolink: https://example.com/changelog
````

#### Rendered Appearance

CommonMark-safe autolink: <https://example.com/docs>

GFM bare URL autolink: https://example.com/changelog

### 8.6 Emoji (GFM Shortcode vs Unicode)

GitHub converts shortcodes such as `:rocket:` or `:white_check_mark:`. Direct Unicode characters (`🚀`, `✅`) work across all renderers without shortcode expansion, though in UI code or documentation tables text labels are often clearer.

#### Copyable Source

````markdown
GFM shortcode: :rocket: Release ready :white_check_mark:

Unicode emoji (portable): 🚀 Release ready ✅
````

#### Rendered Appearance

GFM shortcode: :rocket: Release ready :white_check_mark:

Unicode emoji (portable): 🚀 Release ready ✅

### 8.7 Mermaid Diagrams (Renderer Extension / GitHub Diagrams)

Fenced `mermaid` blocks render flowcharts, sequence diagrams, and state machines in GitHub, VS Code previews, and Mermaid-enabled viewers.

#### Copyable Source

````markdown
```mermaid
flowchart LR
  A["Open File"] --> B{"Size > 10 MB?"}
  B -- "Yes" --> C["Stream in Worker"]
  B -- "No" --> D["Load in Main Buffer"]
  C --> E["Render Viewport"]
  D --> E
```
````

#### Rendered Appearance

```mermaid
flowchart LR
  A["Open File"] --> B{"Size > 10 MB?"}
  B -- "Yes" --> C["Stream in Worker"]
  B -- "No" --> D["Load in Main Buffer"]
  C --> E["Render Viewport"]
  D --> E
```

### 8.8 Collapsible Sections (HTML in GFM / Markdown)

Use `<details>` and `<summary>` to hide long logs, environment tables, or troubleshooting steps until clicked. Leave a blank line after `<summary>...</summary>` if you include Markdown formatting inside the body.

#### Copyable Source

````markdown
<details>
<summary>Click to expand sample build configuration</summary>

```json
{
  "target": "production",
  "sourcemap": false
}
```

</details>
````

#### Rendered Appearance

<details>
<summary>Click to expand sample build configuration</summary>

```json
{
  "target": "production",
  "sourcemap": false
}
```

</details>

### 8.9 Definition Lists (Renderer-Specific Extension)

Definition lists pair a term line with one or more `: Definition` lines. They are supported by Pandoc, Markdown-it (`markdown-it-deflist`), and PHP Markdown Extra, but **not** by standard CommonMark or GitHub READMEs (where they render as plain text).

#### Copyable Source

````markdown
Rope Buffer
: A tree-based text structure that splits large documents into small chunks for fast edits.

Workbox Precache
: A Service Worker asset manifest cached during installation for offline startup.
````

#### Rendered Appearance (in Markdown-it / Pandoc; plain text in strict CommonMark / GFM)

Rope Buffer
: A tree-based text structure that splits large documents into small chunks for fast edits.

Workbox Precache
: A Service Worker asset manifest cached during installation for offline startup.

---

## 9. Complete Software README Template

Copy the entire block below into a new `README.md` and replace every `[Placeholder]` with verified details for your project. It includes all 19 standard sections in order.

````markdown
# [Project Title]

[One-paragraph Project Description: state what the software does, who it is for, and its primary runtime model (for example, local-first desktop app, CLI tool, or offline-capable web app).]

---

## Features

- **[Core Feature 1]**: [Short concrete description of the capability.]
- **[Core Feature 2]**: [Short concrete description of the capability.]
- **[Core Feature 3]**: [Short concrete description of the capability.]
- **[Core Feature 4]**: [Short concrete description of the capability.]

---

## Screenshots

| [Primary View Name] | [Secondary View Name] |
| :--- | :--- |
| ![Descriptive alt text for primary screenshot](docs/screenshots/primary-view.png) | ![Descriptive alt text for secondary screenshot](docs/screenshots/secondary-view.png) |

---

## Installation

### [Option A: Package Manager or Prebuilt Binary]

```bash
[package-manager-or-installer-command]
```

### [Option B: Build from Source]

```bash
git clone https://example.com/[owner]/[repo].git
cd [repo]
[install-dependencies-command]
[build-command]
```

---

## Requirements

| Requirement | Minimum Version | Notes |
| :--- | :--- | :--- |
| [Operating System] | [OS Version(s)] | [Architecture notes, e.g., x86_64 / arm64] |
| [Runtime / Toolchain] | [Version, e.g., Node >= 20 or Rust >= 1.80] | [Required only when building from source] |
| [Browser / Display Server] | [Version or requirement] | [Optional if CLI-only] |

---

## Usage Instructions

1. [Launch the application using `[launch-command]` or open `[application-url]`.]
2. [Open or create a file using `[menu-or-command]`.]
3. [Run `[primary-workflow-command]` to process, preview, or export your work.]

```bash
# Example CLI usage
[binary-name] --input [path/to/file]
```

---

## Configuration

Configure `[Project Title]` through `[config-file-path]` or the in-app **Settings** panel.

```toml
# Example [config-file-path]
theme = "dark"
word_wrap = true
tab_size = 2
```

| Setting | Type | Default | Description |
| :--- | :--- | :--- | :--- |
| `theme` | `string` | `"system"` | [Controls light or dark UI theme] |
| `word_wrap` | `boolean` | `true` | [Wraps long lines at the viewport edge] |
| `tab_size` | `number` | `2` | [Number of spaces per indentation level] |

---

## Keyboard Shortcuts

| Action | Windows / Linux | macOS |
| :--- | :--- | :--- |
| [Open Command Palette] | <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>P</kbd> | <kbd>Cmd</kbd> + <kbd>Shift</kbd> + <kbd>P</kbd> |
| [Save File] | <kbd>Ctrl</kbd> + <kbd>S</kbd> | <kbd>Cmd</kbd> + <kbd>S</kbd> |
| [Find in File] | <kbd>Ctrl</kbd> + <kbd>F</kbd> | <kbd>Cmd</kbd> + <kbd>F</kbd> |
| [Format Document] | <kbd>Alt</kbd> + <kbd>Shift</kbd> + <kbd>F</kbd> | <kbd>Option</kbd> + <kbd>Shift</kbd> + <kbd>F</kbd> |

---

## Project Structure

```text
[repo]/
├── src/                # [Primary application source code]
├── tests/              # [Unit, integration, and end-to-end tests]
├── docs/               # [Architecture, testing, and user documentation]
├── scripts/            # [Build and verification scripts]
└── README.md           # [Project entry documentation]
```

---

## Development Instructions

1. Install dependencies:

   ```bash
   [install-dependencies-command]
   ```

2. Start the local development server or watch build:

   ```bash
   [dev-start-command]
   ```

3. Run type checking and linting before committing:

   ```bash
   [typecheck-command]
   [lint-command]
   ```

---

## Testing Instructions

Run the automated test suites to verify changes:

```bash
# Unit and integration tests
[unit-test-command]

# End-to-end or system tests
[e2e-test-command]
```

Expected output: [Describe the passing summary or verification threshold, e.g., all suites exit 0 with no skipped assertions].

---

## Troubleshooting

<details>
<summary>Issue 1: [Common startup, permission, or build error]</summary>

- **Cause**: [Brief root cause explanation.]
- **Fix**: Run `[diagnostic-or-fix-command]` and verify `[expected-state]`.

</details>

<details>
<summary>Issue 2: [Offline cache or missing asset diagnostic]</summary>

- **Cause**: [Brief root cause explanation.]
- **Fix**: [Steps to clear/repair cache or reinstall required assets.]

</details>

---

## Security and Privacy

- **Data storage**: [State where user files, settings, and caches are stored, e.g., locally on disk or in browser IndexedDB.]
- **Network requests**: [State whether telemetry, analytics, or external CDN calls exist, or confirm zero external network egress.]
- **Sandboxing**: [Describe untrusted input containment, e.g., HTML preview isolation, script timeouts, or OS process sandboxing.]
- **Reporting vulnerabilities**: [Link to `SECURITY.md` or contact channel.]

---

## Offline Functionality

- **Core offline mode**: [Describe which features work completely offline after installation or first load.]
- **Optional assets**: [Describe any optional language packs, diagrams, or grammars that require pre-downloading before going offline.]
- **Cache verification**: [Explain how users can check or repair offline readiness.]

---

## Roadmap

- [ ] [Planned Milestone 1: Short concrete deliverable]
- [ ] [Planned Milestone 2: Short concrete deliverable]
- [ ] [Planned Milestone 3: Short concrete deliverable]

---

## Contributing

1. Fork the repository and create a feature branch from `[default-branch]`.
2. Keep changes focused and add tests for any new behavior or bug fixes.
3. Run `[lint-command]` and `[unit-test-command]` locally before opening a pull request.
4. Open a pull request describing what changed and how it was verified.

---

## Licence

Licensed under the [License Name, e.g., MIT License]. See [LICENSE](LICENSE) for full terms.

---

## Acknowledgements

- **[Upstream Project or Contributor]** — [Reason for attribution or upstream base]
- **[Key Open-Source Library 1]** — [Role in the project]
- **[Key Open-Source Library 2]** — [Role in the project]
````
