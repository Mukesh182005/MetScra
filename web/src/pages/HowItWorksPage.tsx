import { useState } from "react";
import { Check, X } from "lucide-react";
import { Faq, Label, PageHero, SectionHead } from "../components/EditorialUI";
import { FAQ_ITEMS, type Page } from "../lib/editorial";

type NavFn = (p: Page, sourceEl?: HTMLElement | null) => void;

export function HowItWorksPage({ navigate, embedded = false }: { navigate: NavFn; embedded?: boolean }) {
  const [faq, setFaq] = useState(0);

  return (
    <div>
      {!embedded && (
        <PageHero
          num="06"
          kicker="Architecture & Limits"
          title={
            <>
              How MetScar <em className="italic">works</em>
            </>
          }
          lede="A pure Rust engine compiled to WebAssembly runs inside a dedicated browser Web Worker. Nothing is uploaded, stored, or hidden."
        />
      )}

      <section className={embedded ? "pb-16" : "border-t border-[var(--line-strong)] py-16"}>
        <SectionHead
          no="07.1"
          kicker="Pipeline"
          title={
            <>
              Four steps, <em className="italic">fail-closed</em>
            </>
          }
        />
        <div className="mt-10 grid gap-px overflow-hidden rounded-[24px] border border-[var(--line-strong)] bg-[var(--line-strong)] md:grid-cols-2 lg:grid-cols-4">
          {[
            [
              "01",
              "Detect by bytes",
              "Identifies JPEG, PNG, PDF, DOCX, audio (MP3/M4A/WAV/FLAC/OGG), video (MP4/MOV/WebM/MKV), and text strictly from content magic bytes and warns whenever the filename disagrees.",
            ],
            [
              "02",
              "Full File X-Ray",
              "Maps every segment, chunk, PDF object, ZIP entry, audio tag, and video box — flagging GPS, author names, serials, thumbnails, trailing bytes, 3 Tr invisible text and hidden Word runs.",
            ],
            [
              "03",
              "Clean or edit a copy",
              "Strips metadata losslessly across images, audio, and video (with stco/co64 & EBML Void offset preservation), deep-sanitizes PDFs, cleans DOCX with 1980-01-01 timestamps, or writes opt-in edits to name.edited.ext.",
            ],
            [
              "04",
              "Re-scan & prove",
              "Parses every output from scratch before offering name.clean.ext. Any surviving removable risk or error blocks download.",
            ],
          ].map(([num, title, body]) => (
            <article
              key={num}
              data-fountain-item
              className="reveal group bg-[var(--surface)] p-7 transition-colors hover:bg-[var(--paper-2)]"
            >
              <span className="font-serif-d text-[52px] font-light leading-none text-[var(--ink-3)] transition-colors group-hover:text-[var(--vermilion)]">
                {num}
              </span>
              <h3 className="font-serif-d mt-5 text-[22px] font-bold leading-tight">{title}</h3>
              <p className="mt-3 text-[13.5px] leading-[1.75] text-[var(--ink-2)]">{body}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="py-12">
        <div data-fountain-item className="reveal mb-8">
          <Label>07.2 — Scope &amp; transparency</Label>
          <h2 className="font-serif-d mt-3 text-[clamp(2rem,4.6vw,3.2rem)] font-bold leading-[1.04]">
            Honest limits — what MetScar <em className="italic">cannot</em> do
          </h2>
        </div>
        <div className="grid gap-px overflow-hidden rounded-[24px] border border-[var(--line-strong)] bg-[var(--line-strong)] md:grid-cols-2">
          <div data-fountain-item className="bg-[var(--surface)] p-8 sm:p-10">
            <Label>What MetScar does</Label>
            <ul className="mt-6 space-y-4">
              {[
                "Inspects, cleans, and edits 12 formats (JPEG, PNG, PDF, DOCX, MP3, M4A, WAV, FLAC, OGG, MP4/MOV/M4V, WebM/MKV, TXT) completely offline in Rust WebAssembly",
                "Strips removable metadata into a fresh download named name.clean.ext without touching originals",
                "Preserves ICC colour profiles, existing image orientation, and Kannada/Indic U+200C & U+200D text joiners",
                "Refuses encrypted and digitally signed PDFs instead of breaking signatures",
                "Re-scans every cleaned output before enabling download",
                "Audits pasted HTML markup locally with DOMParser (zero fetches)",
                "Audits pasted prose offline in Rust Wasm for direct AI patterns, AI-humanizer cadence, and hidden LLM Unicode",
              ].map((item) => (
                <li key={item} className="flex gap-3 text-[14.5px] leading-relaxed">
                  <Check className="mt-1 h-4 w-4 shrink-0 text-[var(--good)]" aria-hidden="true" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>
          <div data-fountain-item className="fine-grid bg-[var(--dark)] p-8 text-[var(--cream)] sm:p-10">
            <Label light>Honest boundaries</Label>
            <ul className="mt-6 space-y-4">
              {[
                'Known fields only — PASS means "No known risky fields found by MetScar", not absolute invisibility',
                "Visible faces, IDs, street signs, watermarks, camera sensor noise and writing style remain untouched",
                "Stripping C2PA Content Credentials removes cryptographic provenance proof alongside signer claims",
                "PDF attachments, annotations, form values, JS and embedded image metadata are flagged as remaining risks",
                "Cleaning a local copy cannot un-send copies already shared to messaging apps or cloud drives",
                "Zero uploads, zero cookies, zero browser storage, zero tracking",
                "AI Audit reports heuristic writing & humanizer signals only — never claiming cryptographic proof of authorship",
              ].map((item) => (
                <li key={item} className="flex gap-3 text-[14.5px] leading-relaxed text-[var(--cream)]/85">
                  <X className="mt-1 h-4 w-4 shrink-0 text-[var(--vermilion)]" aria-hidden="true" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      <section className="grid gap-10 py-16 lg:grid-cols-12">
        <div className="lg:col-span-4">
          <SectionHead
            no="07.3"
            kicker="Questions"
            title={
              <>
                Limits, stated <em className="italic">plainly</em>
              </>
            }
          />
        </div>
        <div className="lg:col-span-8">
          <Faq items={FAQ_ITEMS} open={faq} setOpen={setFaq} />
        </div>
      </section>

      <section className="pb-24 text-center">
        <p className="font-serif-d mx-auto max-w-[20ch] text-[clamp(2rem,5vw,3.4rem)] font-light leading-[1.1]">
          Read the bytes, <em className="italic text-[var(--accent-ink)]">verify the copy</em>.
        </p>
        <div className="mt-9 flex flex-wrap justify-center gap-3">
          <button
            type="button"
            data-magnetic
            onClick={(e) => navigate("inspect", e.currentTarget)}
            className="btn-fill bg-[var(--ink)] px-7 py-4 text-[13.5px] font-bold text-[var(--paper)]"
          >
            Inspect a file
          </button>
          <button
            type="button"
            onClick={(e) => navigate("cleaner", e.currentTarget)}
            className="btn-fill btn-ink border border-[var(--ink)] px-7 py-[15px] text-[13.5px] font-bold"
          >
            Open Cleaner
          </button>
        </div>
      </section>
    </div>
  );
}

export default HowItWorksPage;
