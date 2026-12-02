export type ScanResult = { success: boolean; message: string; technical?: boolean };
export type ScannerPhase = "idle" | "starting" | "scanning" | "stopping" | "validating" | "result";
export type ScannerSnapshot = { phase: ScannerPhase; result: ScanResult | null };
export interface ScannerCamera {
  start(onDecode: (text: string) => void): Promise<void>;
  dispose(): Promise<void>;
}

// This lock is synchronous: camera callbacks must not depend on React's render timing.
export class ScannerSession {
  private snapshot: ScannerSnapshot = { phase: "idle", result: null };
  private disposed = false;
  private generation = 0;
  private camera: ScannerCamera | null = null;
  private starting: Promise<void> = Promise.resolve();
  private releasing: Promise<void> | null = null;

  constructor(
    private readonly createCamera: () => ScannerCamera,
    private readonly validate: (text: string) => Promise<ScanResult>,
    private readonly publish: (snapshot: ScannerSnapshot) => void,
    private readonly validationTimeoutMs = 20000,
  ) {}

  private update(phase: ScannerPhase, result: ScanResult | null = null) {
    this.snapshot = { phase, result };
    if (!this.disposed) this.publish(this.snapshot);
  }

  private release(): Promise<void> {
    if (this.releasing) return this.releasing;
    const camera = this.camera;
    this.releasing = (async () => {
      // stop() is invalid while html5-qrcode is still acquiring the camera.
      await this.starting.catch(() => {});
      if (camera) await camera.dispose();
    })().finally(() => { this.camera = null; });
    return this.releasing;
  }

  async start() {
    if (this.disposed || !["idle", "result"].includes(this.snapshot.phase)) return;
    const generation = ++this.generation;
    this.update("starting");
    this.releasing = null;
    try {
      this.camera = this.createCamera();
      this.starting = this.camera.start((text) => { void this.decode(text, generation); });
      await this.starting;
      if (this.disposed || generation !== this.generation) return;
      this.update("scanning");
    } catch {
      await this.release().catch(() => {});
      if (this.disposed || generation !== this.generation) return;
      this.update("result", { success: false, technical: true, message: "Não foi possível iniciar a câmera. Confira a permissão, feche outros aplicativos que usam a câmera e tente novamente." });
    }
  }

  private async decode(text: string, generation: number) {
    if (this.disposed || generation !== this.generation || this.snapshot.phase !== "scanning") return;
    this.update("validating");
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await this.release();
      if (this.disposed || generation !== this.generation) return;
      const response = await Promise.race([
        this.validate(text),
        new Promise<ScanResult>((_, reject) => {
          timer = setTimeout(() => reject(new Error("Validation timeout")), this.validationTimeoutMs);
        }),
      ]);
      if (!this.disposed && generation === this.generation) this.update("result", response);
    } catch {
      if (!this.disposed && generation === this.generation) {
        this.update("result", { success: false, technical: true, message: "Não foi possível confirmar a validação. Confira a conexão e leia o mesmo ingresso novamente. Se aparecer como já utilizado, confirme o registro antes de liberar a entrada." });
      }
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async stop() {
    if (this.disposed || !["starting", "scanning"].includes(this.snapshot.phase)) return;
    ++this.generation;
    this.update("stopping");
    try {
      await this.release();
      this.update("idle");
    } catch {
      this.update("result", { success: false, technical: true, message: "A câmera foi interrompida. Tente iniciar novamente; se o problema continuar, recarregue a página." });
    }
  }

  async dispose() {
    this.disposed = true;
    ++this.generation;
    await this.release().catch(() => {});
  }
}
