import type { JSX } from "nsh";
import { platform } from "nsh";
import {
  Dialog as LibraryDialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "nsh-longbridge";

export function Dialog(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  testID?: string;
  onClose?: () => void;
  footer: JSX.Element;
  children: JSX.Element;
}) {
  return (
    <LibraryDialog
      open={props.open}
      onOpenChange={({ open }) => {
        props.onOpenChange(open);
        if (!open) props.onClose?.();
      }}
      accessibilityLabel={props.title}
    >
      <DialogContent
        testID={props.testID}
        showCloseButton={false}
        overlayClass={platform.desktop ? "bg-transparent" : "bg-backdrop"}
        class="w-[420px] max-w-full"
      >
        <DialogHeader>
          <DialogTitle>{props.title}</DialogTitle>
          <If when={props.description}>
            <DialogDescription>{props.description}</DialogDescription>
          </If>
        </DialogHeader>
        {props.children}
        <DialogFooter>{props.footer}</DialogFooter>
      </DialogContent>
    </LibraryDialog>
  );
}
