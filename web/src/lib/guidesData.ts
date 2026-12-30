export type Guide = {
  slug: string;
  no: string;
  title: string;
  dek: string;
  read: string;
  sections: [string, string][];
};

export const GUIDES: Guide[] = [
  {
    slug: "magic-bytes",
    no: "G.01",
    title: "Reading magic bytes & hidden tails",
    read: "4 min",
    dek: "The first bytes of a file are its fingerprint — and the bytes after the end marker often hold surprises.",
    sections: [
      [
        "A signature, not a label",
        "Binary formats begin with fixed byte sequences chosen by their specifications — 89 50 4E 47 for PNG, FF D8 FF for JPEG, %PDF- for PDF. MetScar always inspects content bytes rather than trusting the filename extension, and warns whenever the two disagree.",
      ],
      [
        "What hides after the end marker",
        "Many viewers stop reading at JPEG EOI (FF D9), PNG IEND, or PDF %%EOF. Extra bytes appended behind those markers — such as motion-photo video payloads or stashed text — stay invisible in normal viewers until an X-Ray structure scan exposes and strips them.",
      ],
      [
        "Container formats",
        "DOCX files are ZIP archives containing [Content_Types].xml and word/document.xml. Checking both the outer ZIP signature and the inner package entries lets MetScar distinguish real Word documents from plain archives.",
      ],
      [
        "What a signature cannot prove",
        "A valid header only identifies the container. Hidden layers, invisible text runs, embedded thumbnails and custom XML require full structural parsing — which is why MetScar maps every chunk, segment, object and entry.",
      ],
    ],
  },
  {
    slug: "exif-privacy",
    no: "G.02",
    title: "EXIF, XMP and photo privacy",
    read: "5 min",
    dek: "Photographs record camera serials, GPS coordinates, software histories and thumbnails. Here is what MetScar strips and what it preserves.",
    sections: [
      [
        "What cameras embed",
        "Phones and cameras write EXIF, XMP and IPTC blocks inside JPEG and PNG files: GPS coordinates, capture timestamps, device serial numbers, artist names, software identifiers and embedded preview thumbnails that may even show an uncropped version of the shot.",
      ],
      [
        "Lossless cleaning without colour shift",
        "Re-encoding a JPEG degrades quality. Instead, MetScar parses the raw segments, drops metadata segments and APP0/MPF extras, preserves the ICC colour profile so colours stay accurate, and rebuilds only an existing Orientation tag when present.",
      ],
      [
        "C2PA provenance trade-off",
        "Some cameras attach C2PA Content Credentials proving how an image was captured or edited. Removing those blocks cleans signer and editing claims, and MetScar explicitly warns you that cryptographic provenance is lost.",
      ],
      [
        "Verify every output",
        "Before offering a download named name.clean.ext, MetScar parses the freshly written bytes from scratch and blocks download if any removable risky field survived or any new metadata appeared.",
      ],
    ],
  },
  {
    slug: "pdf-docx-hidden",
    no: "G.03",
    title: "Hidden layers in PDF & DOCX files",
    read: "6 min",
    dek: "Author fields are only the surface. Comments, tracked changes, invisible 3 Tr text, OCG layers and embedded images all carry trails.",
    sections: [
      [
        "Full PDF rewrite vs incremental saves",
        "Deleting an Info key in-place often leaves old objects in the file body. MetScar strips /Info and all XMP streams, prunes unreferenced objects, and writes a fresh PDF copy — while refusing encrypted or digitally signed files rather than silently breaking signatures.",
      ],
      [
        "What PDF cleaning flags as remaining risks",
        "Attachments, reviewer annotations, form field values, JavaScript actions, hidden optional-content layers (/OCGs), invisible text rendering mode (3 Tr), tagged table /ActualText and metadata inside embedded images are surfaced clearly so you decide how to handle them.",
      ],
      [
        "DOCX package hygiene",
        "Word files store author names, edit counts and company strings in docProps/*.xml, thumbnails in docProps/thumbnail.*, and EXIF inside word/media/*. MetScar empties docProps, strips thumbnails, cleans embedded JPEG/PNG media and normalises ZIP timestamps to 1980-01-01.",
      ],
      [
        "Always inspect the X-Ray tabs",
        "Use Overview & Contents and File Structure to inspect every embedded font, URI, ZIP entry and PDF object before and after cleaning.",
      ],
    ],
  },
  {
    slug: "open-graph",
    no: "G.04",
    title: "Open Graph & local markup auditing",
    read: "4 min",
    dek: "Inspect how a web page describes itself to search engines and link cards without routing requests through third-party servers.",
    sections: [
      [
        "Why paste the HTML source",
        "Browsers enforce the same-origin policy and block direct cross-origin fetches. Rather than proxying URLs through a remote server, MetScar's local Scraper parses pasted HTML inside this tab with DOMParser — zero network calls.",
      ],
      [
        "The five social tags that matter",
        "og:title, og:description, og:image, og:url and og:type control almost every link preview on messaging apps and social feeds, while twitter:card selects the card layout.",
      ],
      [
        "Fifteen plain checks",
        "The completeness score checks title, description length, canonical URL, viewport, charset, favicon, Open Graph, Twitter Card, JSON-LD blocks, single H1 discipline and lang attribute.",
      ],
    ],
  },
];
