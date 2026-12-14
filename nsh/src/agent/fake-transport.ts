import type {
  LineTransport,
  SpawnExit,
  TransportFactory,
  TransportRequest,
} from "./types";

// Test-only line transport. Nothing in production code imports this.
export class FakeTransport implements LineTransport {
  readonly request: TransportRequest;
  readonly written: string[] = [];
  closed = false;
  onWrite: ((line: string, transport: FakeTransport) => void) | null = null;
  private lineHandler: ((line: string) => void) | null = null;
  private exitHandler: ((exit: SpawnExit) => void) | null = null;

  constructor(request: TransportRequest) {
    this.request = request;
  }

  writeLine(line: string): void {
    this.written.push(line);
    this.onWrite?.(line, this);
  }

  onLine(handler: (line: string) => void): void {
    this.lineHandler = handler;
  }

  onExit(handler: (exit: SpawnExit) => void): void {
    this.exitHandler = handler;
  }

  close(): void {
    this.closed = true;
  }

  push(line: string | Record<string, unknown>): void {
    this.lineHandler?.(typeof line === "string" ? line : JSON.stringify(line));
  }

  exit(code: number | null = 0, signal: string | null = null): void {
    this.exitHandler?.({ code, signal });
  }

  writtenJson(): Record<string, unknown>[] {
    return this.written.map((line) => JSON.parse(line) as Record<string, unknown>);
  }
}

export function fakeTransportFactory(
  script?: (transport: FakeTransport) => void,
): {
  factory: TransportFactory;
  transports: FakeTransport[];
  transport: () => FakeTransport;
} {
  const transports: FakeTransport[] = [];
  const factory: TransportFactory = (request) => {
    const transport = new FakeTransport(request);
    if (script) script(transport);
    transports.push(transport);
    return transport;
  };
  return {
    factory,
    transports,
    transport: () => {
      const transport = transports[0];
      if (transport === undefined) throw new Error("transport was not created");
      return transport;
    },
  };
}
