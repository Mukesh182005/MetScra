//! Dev-only Criterion benchmarks for `metscar-core` hot paths (Suite 8A).
//! Uses deterministic generated inputs only; never compiled into CLI or WASM release artifacts.

use std::time::Duration;

use criterion::{black_box, criterion_group, criterion_main, Criterion};
use metscar_core::ai_audit::{audit_text, clean_text, AiCleanOptions};
use metscar_core::detect::detect;
use metscar_core::{clean, inspect, CleanOptions};

const SHORT_HUMANIZED: &str = "Honestly, most people get deep work completely wrong — it's not just about working harder, it's about protecting your attention. \
Think about it. \
Here's the thing: modern teams drown in alerts while chasing another shiny platform, framework, and ecosystem\u{202F}— it isn't about longer hours, it's about sharper habits. \
Sound familiar? \
Look, when you step back from the noise, the real challenge, hurdle, and bottleneck becomes obvious right away. \
That matters. \
At the end of the day, meaningful progress is less about speed and more about clarity — and that shift changes everything.";

fn make_long_flagged_text() -> String {
    let para = "Sure! Here's a comprehensive overview:\n\n\
🚀 Key Takeaways\n\
- **Seamless Integration:** In today's rapidly evolving landscape, organizations are embarking on a journey to leverage cutting-edge tools that streamline collaboration\u{202F}— underscoring the importance of robust systems.\n\
- **Transformative Value:** Moreover, this pivotal framework serves as a testament to holistic productivity — fostering innovation, speed, and clarity across every team.\n\
Honestly, it's not just about tools — it's about habits. At the end of the day, utilizing state-of-the-art processes is paramount due to the fact that it helps teams unlock the full potential of their work.\n\n";
    para.repeat(8)
}

fn make_planted_png() -> Vec<u8> {
    fn chunk(kind: &[u8; 4], data: &[u8]) -> Vec<u8> {
        let mut out = Vec::with_capacity(12 + data.len());
        out.extend_from_slice(&(data.len() as u32).to_be_bytes());
        out.extend_from_slice(kind);
        out.extend_from_slice(data);
        let crc = crc32fast::hash(out.get(4..).unwrap_or(&[]));
        out.extend_from_slice(&crc.to_be_bytes());
        out
    }
    let mut png = Vec::from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
    png.extend_from_slice(&chunk(b"IHDR", &[0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]));
    png.extend_from_slice(&chunk(b"tEXt", b"Author\0TEST_AUTHOR"));
    png.extend_from_slice(&chunk(b"tEXt", b"Software\0BenchStudio 1.0"));
    png.extend_from_slice(&chunk(
        b"IDAT",
        &[
            0x78, 0x9C, 0x63, 0x60, 0x60, 0x60, 0x00, 0x00, 0x00, 0x04, 0x00, 0x01,
        ],
    ));
    png.extend_from_slice(&chunk(b"IEND", &[]));
    png.extend_from_slice(b"TRAILING_BENCH_BYTES");
    png
}

fn make_large_text_file(target_bytes: usize) -> Vec<u8> {
    let line = "Field survey log entry 2026-12-30: normal prose line without PII to measure hashing and scanning overhead.\n";
    let repeats = (target_bytes / line.len()).max(1);
    let mut out = String::with_capacity(repeats * line.len() + 128);
    out.push_str(
        "Contact: bench.editor@example.org | Mobile: +91 98765 43210 | note\u{200B}check\n",
    );
    for _ in 0..repeats {
        out.push_str(line);
    }
    out.into_bytes()
}

fn bench_ai_audit(c: &mut Criterion) {
    let mut group = c.benchmark_group("ai_audit");
    group.sample_size(20);
    group.measurement_time(Duration::from_secs(4));

    let long_text = make_long_flagged_text();
    let opts = AiCleanOptions::default();

    group.bench_function("audit_text_short_93w", |b| {
        b.iter(|| audit_text(black_box(SHORT_HUMANIZED)))
    });
    group.bench_function("clean_text_short_93w", |b| {
        b.iter(|| clean_text(black_box(SHORT_HUMANIZED), black_box(&opts)))
    });
    group.bench_function("audit_text_long_flagged", |b| {
        b.iter(|| audit_text(black_box(&long_text)))
    });
    group.bench_function("clean_text_long_flagged", |b| {
        b.iter(|| clean_text(black_box(&long_text), black_box(&opts)))
    });
    group.finish();
}

fn bench_file_inspect_clean(c: &mut Criterion) {
    let mut group = c.benchmark_group("file_core");
    group.sample_size(20);
    group.measurement_time(Duration::from_secs(4));

    let png = make_planted_png();
    let text_2mb = make_large_text_file(2 * 1024 * 1024);
    let clean_opts = CleanOptions::default();

    group.bench_function("inspect_planted_png", |b| {
        b.iter(|| inspect(black_box(&png), black_box("bench.png")))
    });
    group.bench_function("clean_planted_png", |b| {
        b.iter(|| {
            clean(
                black_box(&png),
                black_box("bench.png"),
                black_box(&clean_opts),
            )
        })
    });
    group.bench_function("inspect_2mb_text", |b| {
        b.iter(|| inspect(black_box(&text_2mb), black_box("large.txt")))
    });
    group.bench_function("clean_2mb_text", |b| {
        b.iter(|| {
            clean(
                black_box(&text_2mb),
                black_box("large.txt"),
                black_box(&clean_opts),
            )
        })
    });
    group.finish();
}

fn bench_detect_binary_precheck(c: &mut Criterion) {
    let mut group = c.benchmark_group("detect_precheck");
    group.sample_size(20);
    group.measurement_time(Duration::from_secs(4));

    // 16 MiB unknown binary blob whose bytes are valid UTF-8/ASCII except early NUL/C0 controls
    // (worst-case for naive full-buffer std::str::from_utf8 before checking binary controls).
    let mut bin_early = vec![b'A'; 16 * 1024 * 1024];
    for b in bin_early.iter_mut().skip(64).take(4) {
        *b = 0x00;
    }

    // 16 MiB unknown binary blob with NUL byte at offset 4,096 (inside 8 KiB pre-check window).
    let mut bin_4kb = vec![b'B'; 16 * 1024 * 1024];
    if let Some(slot) = bin_4kb.get_mut(4096) {
        *slot = 0x00;
    }

    let text_2mb = make_large_text_file(2 * 1024 * 1024);

    group.bench_function("detect_16mb_unknown_binary_early_nul", |b| {
        b.iter(|| detect(black_box(&bin_early), black_box("unknown.bin")))
    });
    group.bench_function("detect_16mb_unknown_binary_nul_at_4kb", |b| {
        b.iter(|| detect(black_box(&bin_4kb), black_box("unknown4k.bin")))
    });
    group.bench_function("detect_2mb_valid_utf8_text", |b| {
        b.iter(|| detect(black_box(&text_2mb), black_box("large.txt")))
    });
    group.finish();
}

criterion_group!(
    benches,
    bench_ai_audit,
    bench_file_inspect_clean,
    bench_detect_binary_precheck
);
criterion_main!(benches);
