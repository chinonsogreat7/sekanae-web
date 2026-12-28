import { useEffect, useState } from "react";
import { commerce } from "../api/commerce";
import type { PublicKeyCredentialCreationOptionsJSON } from "@simplewebauthn/browser";
import type { AdminRequest } from "../../packages/admin/src/workflows";
const path = "admin/security/passkeys";
type Key = { id: string; label: string; used_at?: string };
export function Passkeys({ request }: { request: AdminRequest }) {
  const [keys, set] = useState<Key[]>(),
    [message, say] = useState(""),
    [busy, working] = useState(false);
  useEffect(() => {
    commerce<Key[]>(path)
      .then(set)
      .catch(() => say("Passkeys unavailable."));
  }, []);
  async function manage(label: string, id?: string) {
    working(true);
    try {
      if (id) await request("/api/" + path + "/remove", { method: "POST", body: JSON.stringify({ id }) });
      else {
        const { startRegistration } = await import("@simplewebauthn/browser");
        const options = await commerce<{ id: string; options: PublicKeyCredentialCreationOptionsJSON }>(
          path + "/options",
          {},
        );
        const response = await startRegistration({ optionsJSON: options.options });
        await commerce(path, { id: options.id, label, response });
      }
      set(await commerce<Key[]>(path));
      say(id ? "Passkey removed." : "Passkey registered.");
    } catch {
      say("Passkey change was not confirmed. Refresh before retrying.");
    } finally {
      working(false);
    }
  }
  return (
    <article className="admin-panel">
      <h2>Passkeys</h2>
      <p>
        Use a passkey after your password instead of entering a code. Keep your authenticator and recovery
        codes. A password reset or account recovery removes registered passkeys.
      </p>
      {keys?.map((k) => (
        <p key={k.id}>
          {k.label} · {k.used_at ? new Date(k.used_at).toLocaleDateString() : "Never used"}{" "}
          <button
            disabled={busy}
            onClick={() => {
              if (confirm("Remove this passkey?")) void manage(k.label, k.id);
            }}
          >
            Remove
          </button>
        </p>
      ))}
      {keys && keys.length < 8 && (
        <form
          className="commerce-form"
          onSubmit={(e) => {
            e.preventDefault();
            void manage(String(new FormData(e.currentTarget).get("label")));
          }}
        >
          <label>
            Passkey name
            <input required maxLength={60} name="label" placeholder="My phone" />
          </label>
          <button disabled={busy}>Add passkey</button>
        </form>
      )}
      <p role="status">{message}</p>
    </article>
  );
}
