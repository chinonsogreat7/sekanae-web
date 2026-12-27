import { useEffect, useRef } from "react";

export function RecoveryCodesDialog({ codes, onDismiss }: { codes: string[]; onDismiss: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  function download() {
    const content = [
      "Sekanae Studio recovery codes",
      "Each code works once. Store these privately.",
      "",
      ...codes,
      "",
    ];
    const url = URL.createObjectURL(new Blob([content.join("\n")], { type: "text/plain" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "sekanae-recovery-codes.txt";
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <dialog className="studio-recovery" ref={dialog} aria-labelledby="recovery-heading" onCancel={onDismiss}>
      <p className="microcopy">Account security</p>
      <h2 id="recovery-heading">Save your recovery codes</h2>
      <p>
        Each code works once with your password to replace a lost authenticator. Save them in a password
        manager or keep a printed copy somewhere safe. You won’t see these codes again.
      </p>
      <ul>
        {codes.map((code) => (
          <li key={code}>
            <code>{code}</code>
          </li>
        ))}
      </ul>
      <div className="studio-actions">
        <button type="button" onClick={download}>
          Download codes
        </button>
        <button type="button" onClick={onDismiss}>
          I’ve saved my codes
        </button>
      </div>
    </dialog>
  );
}
