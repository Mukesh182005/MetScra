export type WorkerRequest =
  | {
      id: number;
      kind: "ping";
    }
  | {
      id: number;
      kind: "inspect";
      fileName: string;
      bytes: ArrayBuffer;
      optionsJson: string;
    }
  | {
      id: number;
      kind: "clean";
      fileName: string;
      bytes: ArrayBuffer;
      optionsJson: string;
    }
  | {
      id: number;
      kind: "edit";
      fileName: string;
      bytes: ArrayBuffer;
      patchJson: string;
    }
  | {
      id: number;
      kind: "audit_ai";
      text: string;
    }
  | {
      id: number;
      kind: "clean_ai";
      text: string;
      optionsJson: string;
    };

export type WorkerResponse =
  | {
      id: number;
      ok: true;
      kind: "ping";
      engineVersion: string;
    }
  | {
      id: number;
      ok: true;
      kind: "inspect";
      reportJson: string;
      engineVersion: string;
    }
  | {
      id: number;
      ok: true;
      kind: "clean";
      reportJson: string;
      outputBytes: ArrayBuffer | null;
      outputName: string;
      engineVersion: string;
    }
  | {
      id: number;
      ok: true;
      kind: "edit";
      reportJson: string;
      outputBytes: ArrayBuffer | null;
      outputName: string;
      engineVersion: string;
    }
  | {
      id: number;
      ok: true;
      kind: "audit_ai";
      reportJson: string;
      engineVersion: string;
    }
  | {
      id: number;
      ok: true;
      kind: "clean_ai";
      outcomeJson: string;
      engineVersion: string;
    }
  | {
      id: number;
      ok: false;
      error: string;
    };
