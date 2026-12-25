use crate::config::{DesktopConfig, SplitDirection, ThemeMode};
use crate::gui::SoftwareGuiRenderer;
use crate::mmap::{
    black_box_idle_buffer_rss, format_mb, get_memory_rss_kb, get_peak_rss_kb, inspect_file,
    load_file, print_memory_stats, throughput_mb_s, TempFileGuard, RSS_BUDGET_20K_MB,
    RSS_BUDGET_MB,
};
use crate::shell::DesktopShell;
use notepadxx_core::buffer::OxideBuffer;
use std::io;
use std::process;
use std::time::Instant;

pub fn build_line_corpus(line_count: usize) -> OxideBuffer {
    let mut text = String::with_capacity(line_count * 64);
    for i in 0..line_count {
        if i % 100 == 0 {
            text.push_str(&format!(
                "Line {i:06}: The quick brown fox jumps over the lazy target _NEEDLE_.\n"
            ));
        } else {
            text.push_str(&format!(
                "Line {i:06}: The quick brown fox jumps over the lazy dog.\n"
            ));
        }
    }
    OxideBuffer::from_str(&text)
}

fn ensure_parity(label: &str, actual: usize, expected: usize, field: &str) -> io::Result<()> {
    if actual != expected {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            format!("[{label}] {field} mismatch: buffer={actual}, inspected={expected}"),
        ));
    }
    Ok(())
}

pub fn run_corpus_mmap_benchmark(label: &str, total_bytes: usize) -> io::Result<()> {
    // 64-byte ASCII line containing both `_NEEDLE_` and `target`.
    const LINE_PATTERN: &[u8] =
        b"0123456789abcdef_NEEDLE_0123456789abcdef_target_0123456789abcde\n";
    let guard = TempFileGuard::create_repeated_pattern("oxide-bench", LINE_PATTERN, total_bytes)?;

    let inspect_start = Instant::now();
    let inspected = inspect_file(guard.path())?;
    let inspect_elapsed = inspect_start.elapsed();

    let load_start = Instant::now();
    let buffer = load_file(guard.path())?;
    let load_elapsed = load_start.elapsed();

    let hash_start = Instant::now();
    let buf_hash = buffer.compute_hash();
    let hash_elapsed = hash_start.elapsed();

    ensure_parity(label, inspected.bytes, total_bytes, "total_bytes")?;
    ensure_parity(label, buffer.len_bytes(), inspected.bytes, "len_bytes")?;
    ensure_parity(label, buffer.len_chars(), inspected.chars, "len_chars")?;
    ensure_parity(label, buffer.len_lines(), inspected.lines, "len_lines")?;
    if buf_hash != inspected.fnv1a_hash {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            format!(
                "[{label}] fnv1a_hash mismatch: buffer={}, inspected={}",
                buf_hash, inspected.fnv1a_hash
            ),
        ));
    }

    println!(
        "  [{label}] {} B | inspect: {:.2?} ({:.1} MB/s) | load: {:.2?} ({:.1} MB/s) | hash: {:.2?} ({:.1} MB/s) | fnv1a={}",
        total_bytes,
        inspect_elapsed,
        throughput_mb_s(total_bytes, inspect_elapsed),
        load_elapsed,
        throughput_mb_s(total_bytes, load_elapsed),
        hash_elapsed,
        throughput_mb_s(total_bytes, hash_elapsed),
        buf_hash
    );
    print_memory_stats("    ");

    if total_bytes >= 100 * 1024 * 1024 {
        if let (Some(rss_kb), Some(hwm_kb)) = (get_memory_rss_kb(), get_peak_rss_kb()) {
            let rss_mb = format_mb(rss_kb);
            let hwm_mb = format_mb(hwm_kb);
            if rss_mb < RSS_BUDGET_MB && hwm_mb < RSS_BUDGET_MB {
                println!(
                    "    [PASS] >100 MB mmap budget respected: VmRSS={:.2} MB, Peak VmHWM={:.2} MB (< {:.0} MB)",
                    rss_mb, hwm_mb, RSS_BUDGET_MB
                );
            } else {
                return Err(io::Error::other(format!(
                    ">100 MB mmap budget exceeded: VmRSS={rss_mb:.2} MB, Peak VmHWM={hwm_mb:.2} MB (budget < {RSS_BUDGET_MB:.0} MB)"
                )));
            }
        }
    }

    drop(buffer);
    Ok(())
}

fn run_benchmark_checked() -> Result<(), String> {
    println!("\n[Benchmark] Running notepadxx-oxide native benchmark suite...");
    let suite_start = Instant::now();

    // 1. Cold empty OxideBuffer init & idle RSS (1 open buffer)
    black_box_idle_buffer_rss();

    // 2. Bulk insertion of 20,000 lines
    let mut buffer = OxideBuffer::new();
    let line_count = 20_000;
    println!("[2/7] Inserting {} lines into OxideBuffer...", line_count);
    let insert_start = Instant::now();
    for i in 0..line_count {
        let entry = if i % 100 == 0 {
            format!("Line {i:06}: The quick brown fox jumps over the lazy target _NEEDLE_.\n")
        } else {
            format!("Line {i:06}: The quick brown fox jumps over the lazy dog.\n")
        };
        buffer
            .insert(buffer.len_chars(), &entry)
            .map_err(|e| format!("20k-line insertion failed: {e}"))?;
    }
    let insert_elapsed = insert_start.elapsed();
    println!(
        "      Inserted {} lines ({} chars, {} B) in {:.2?}",
        buffer.len_lines(),
        buffer.len_chars(),
        buffer.len_bytes(),
        insert_elapsed
    );
    print_memory_stats("      20k-line ");
    if let (Some(rss_kb), Some(hwm_kb)) = (get_memory_rss_kb(), get_peak_rss_kb()) {
        let rss_mb = format_mb(rss_kb);
        let hwm_mb = format_mb(hwm_kb);
        if rss_mb < RSS_BUDGET_20K_MB && hwm_mb < RSS_BUDGET_20K_MB {
            println!(
                "      [PASS] 20k-line RSS budget respected: VmRSS={:.2} MB, Peak VmHWM={:.2} MB (< {:.0} MB)",
                rss_mb, hwm_mb, RSS_BUDGET_20K_MB
            );
        } else {
            return Err(format!(
                "20k-line RSS budget exceeded: VmRSS={rss_mb:.2} MB, Peak VmHWM={hwm_mb:.2} MB (budget < {RSS_BUDGET_20K_MB:.0} MB)"
            ));
        }
    }

    // 3. 1,000-char edit (insert + delete)
    let edit_payload = "x".repeat(1_000);
    let mid_idx = buffer.len_chars() / 2;
    let edit_insert_start = Instant::now();
    buffer
        .insert(mid_idx, &edit_payload)
        .map_err(|e| format!("1000-char insert failed: {e}"))?;
    let edit_insert_elapsed = edit_insert_start.elapsed();

    let edit_delete_start = Instant::now();
    buffer
        .delete(mid_idx..(mid_idx + 1_000))
        .map_err(|e| format!("1000-char delete failed: {e}"))?;
    let edit_delete_elapsed = edit_delete_start.elapsed();
    println!(
        "[3/7] 1,000-char edit: insert={:.2?}, delete={:.2?}",
        edit_insert_elapsed, edit_delete_elapsed
    );

    // 4. 1,000-iteration VecDeque undo/redo eviction (max_history = 100)
    buffer.clear_history();
    buffer.set_max_history(100);
    let evict_start = Instant::now();
    for _ in 0..1_000 {
        buffer
            .insert(0, "a")
            .map_err(|e| format!("Eviction insert failed: {e}"))?;
    }
    let evict_insert_elapsed = evict_start.elapsed();

    let undo_start = Instant::now();
    let mut undone = 0usize;
    while buffer.undo().map_err(|e| format!("Undo failed: {e}"))? {
        undone += 1;
    }
    let undo_elapsed = undo_start.elapsed();
    if undone != 100 {
        return Err(format!(
            "max_history=100 must evict older edits (undone={undone})"
        ));
    }

    let redo_start = Instant::now();
    let mut redone = 0usize;
    while buffer.redo().map_err(|e| format!("Redo failed: {e}"))? {
        redone += 1;
    }
    let redo_elapsed = redo_start.elapsed();
    if redone != 100 {
        return Err(format!("Expected 100 redos, got {redone}"));
    }
    println!(
        "[4/7] 1,000-iter VecDeque eviction (max_history=100): 1k inserts={:.2?}, 100 undos={:.2?}, 100 redos={:.2?}",
        evict_insert_elapsed, undo_elapsed, redo_elapsed
    );
    drop(buffer);

    // 5. memmap2 + streaming FNV-1a corpora (100 KB, 10 MB, 50 MB, 105 MB)
    // Run before large SearchMatch vector allocations so VmHWM reflects Rope + mmap footprint.
    println!("[5/7] memmap2 streaming corpus benchmarks (temp_dir, auto-cleaned via RAII Drop):");
    let corpora = [
        ("100 KB", 100 * 1024),
        ("10 MB", 10 * 1024 * 1024),
        ("50 MB", 50 * 1024 * 1024),
        ("105 MB", 105 * 1024 * 1024),
    ];
    for (label, size) in corpora {
        run_corpus_mmap_benchmark(label, size)
            .map_err(|err| format!("[{label}] Benchmark error: {err}"))?;
    }

    // 6. Search benchmarks: 20k & 100k regex + literal + Unicode CI ("İx" / "i\u{0307}x")
    let buf_20k = build_line_corpus(20_000);
    let regex_20k_start = Instant::now();
    let regex_20k = buf_20k
        .search_regex(r"\b\w{4}\b", true)
        .map_err(|e| format!("20k regex failed: {e}"))?;
    let regex_20k_elapsed = regex_20k_start.elapsed();

    let plain_20k_start = Instant::now();
    let plain_20k = buf_20k.search_plain("_NEEDLE_", true);
    let plain_20k_elapsed = plain_20k_start.elapsed();
    drop(buf_20k);

    let buf_100k = build_line_corpus(100_000);
    let regex_100k_start = Instant::now();
    let regex_100k = buf_100k
        .search_regex(r"\b\w{4}\b", true)
        .map_err(|e| format!("100k regex failed: {e}"))?;
    let regex_100k_elapsed = regex_100k_start.elapsed();

    let plain_100k_start = Instant::now();
    let plain_100k = buf_100k.search_plain("_NEEDLE_", true);
    let plain_100k_elapsed = plain_100k_start.elapsed();
    drop(buf_100k);

    let unicode_corpus = format!(
        "{}İx{}i\u{0307}x{}",
        "A".repeat(70_000),
        "B".repeat(5_000),
        "C".repeat(5_000)
    );
    let unicode_buf = OxideBuffer::from_str(&unicode_corpus);
    let unicode_start = Instant::now();
    let unicode_hits_decomp = unicode_buf.search_plain("i\u{0307}x", false);
    let unicode_hits_comp = unicode_buf.search_plain("İx", false);
    let unicode_elapsed = unicode_start.elapsed();
    if unicode_hits_decomp.len() != 2 || unicode_hits_comp.len() != 2 {
        return Err(format!(
            "Unexpected Unicode CI hit counts: decomp={}, comp={}",
            unicode_hits_decomp.len(),
            unicode_hits_comp.len()
        ));
    }
    drop(unicode_buf);

    println!("[6/7] Search benchmarks:");
    println!(
        "      20,000 lines:  regex \\b\\w{{4}}\\b -> {} hits in {:.2?} | plain '_NEEDLE_' -> {} hits in {:.2?}",
        regex_20k.len(),
        regex_20k_elapsed,
        plain_20k.len(),
        plain_20k_elapsed
    );
    println!(
        "      100,000 lines: regex \\b\\w{{4}}\\b -> {} hits in {:.2?} | plain '_NEEDLE_' -> {} hits in {:.2?}",
        regex_100k.len(),
        regex_100k_elapsed,
        plain_100k.len(),
        plain_100k_elapsed
    );
    println!(
        "      Unicode CI ('İx' / 'i\\u{{0307}}x' over ~80 KB): {} + {} hits in {:.2?}",
        unicode_hits_decomp.len(),
        unicode_hits_comp.len(),
        unicode_elapsed
    );

    // 7. Cold-boot DesktopShell + SoftwareGuiRenderer 1280x800 frame rasterization
    let gui_start = Instant::now();
    let mut shell = DesktopShell::new(
        "bench-gui",
        DesktopConfig {
            theme: ThemeMode::Dark,
            font_size: 14,
            ..Default::default()
        },
    );
    shell.open_tab(
        "bench.rs",
        "bench.rs",
        "rust",
        None,
        "fn main() {\n    println!(\"benchmark\");\n}\n",
    );
    shell.open_tab("notes.md", "notes.md", "markdown", None, "# Notes\nReady\n");
    shell.split_pane(SplitDirection::Horizontal);
    shell.set_viewport(1280.0, 800.0, 16.0);
    let mut renderer = SoftwareGuiRenderer::new(1280, 800);
    shell.render_frame(&mut renderer);
    let gui_elapsed = gui_start.elapsed();
    let non_bg = renderer.non_background_pixel_count();
    println!(
        "[7/7] DesktopShell + SoftwareGuiRenderer 1280x800 cold frame: {:.2?} (non-bg pixels: {})",
        gui_elapsed, non_bg
    );
    if let Some(rss_kb) = get_memory_rss_kb() {
        println!(
            "      Post-GUI VmRSS: {:.2} MB ({} KB)",
            format_mb(rss_kb),
            rss_kb
        );
    }
    if let Some(hwm_kb) = get_peak_rss_kb() {
        let hwm_mb = format_mb(hwm_kb);
        if hwm_mb >= RSS_BUDGET_MB {
            return Err(format!(
                "Peak VmHWM {hwm_mb:.2} MB exceeded {RSS_BUDGET_MB:.0} MB budget"
            ));
        }
    }

    println!("\n[Summary]");
    print_memory_stats("  Final ");
    println!("  Total Benchmark Duration: {:.2?}", suite_start.elapsed());
    Ok(())
}

pub fn run_benchmark() {
    if let Err(err) = run_benchmark_checked() {
        eprintln!("[Benchmark] Failed: {err}");
        process::exit(1);
    }
}
