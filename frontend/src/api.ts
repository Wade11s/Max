import type { CaptureResult, ItemPage, ReaderPage } from "./mygo";
import { ReaderService } from "./mygo";

export const api = {
  inbox(cursor = ""): Promise<ItemPage> {
    return ReaderService.listInbox(cursor);
  },
  library(cursor = "", contentType = "", readingState = ""): Promise<ItemPage> {
    return ReaderService.listLibrary(cursor, contentType, readingState);
  },
  read(id: string, cursor = ""): Promise<ReaderPage> {
    return ReaderService.readItem(id, cursor);
  },
  captureURL(url: string, contentType: string): Promise<CaptureResult> {
    return ReaderService.captureURL(url, contentType);
  },
  importPDF(contentType: string): Promise<CaptureResult> {
    return ReaderService.importPDF(contentType);
  },
  importPDFPath(path: string, contentType: string): Promise<CaptureResult> {
    return ReaderService.importPDFPath(path, contentType);
  },
  retry(id: string) {
    return ReaderService.retryExtraction(id);
  },
};
