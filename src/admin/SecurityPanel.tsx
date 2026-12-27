import {Passkeys} from "./Passkeys";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { AdminRequest } from "../../packages/admin/src/workflows";
import { staffRoles, type StaffRole, type StudioRole } from "../../packages/admin/src/permissions";

type Access = {
  mfaAvailable: boolean;
  mfaVerified: boolean;
  trustedSignIn: boolean;
  recoveryCodesRemaining: number;
  devices: {
    id: string;
    browser: string;
    current: boolean;
    createdAt: string;
    lastUsedAt: string;
    expiresAt: string;
  }[];
  sessions: {
    id: string;
    current: boolean;
    createdAt: string;
    expiresAt: string;
  }[];
};
type Member = {
  id: string;
  email: string;
  role: StaffRole;
  activationExpires?: string;
  enabled: boolean;
  sessions: number;
};
const roles = staffRoles.map((role) => (
  <option value={role} key={role}>
    {role[0].toUpperCase() + role.slice(1)}
  </option>
));

export function SecurityPanel({
  request,
  role,
  email,
  children,
  onUpdate,
  onCodes,
  onSignedOut,
}: {
  request: AdminRequest;
  role: StudioRole;
  email: string;
  children: ReactNode;
  onUpdate: () => void;
  onCodes: (codes: string[]) => void;
  onSignedOut: () => void;
}) {
  const [info, setInfo] = useState<Access>();
  const [members, setMembers] = useState<Member[]>([]);
  const [password, setPassword] = useState("");
  const [setupKey, setSetupKey] = useState("");
  const [code, setCode] = useState("");
  const [trustDevice, setTrustDevice] = useState(false);
  const [verification, setVerification] = useState<"verify" | "recovery-codes">();
  const [staffEmail, setStaffEmail] = useState("");
  const [staffRole, setStaffRole] = useState<StaffRole>("support");
  const [invitation, setInvitation] = useState<{ email: string; key: string }>();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);
  const latest = useRef(request);
  useEffect(() => {
    latest.current = request;
  }, [request]);
  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    async function load() {
      const { data } = await latest.current<Access>("/api/admin/security", { signal });
      if (signal.aborted) return;
      setInfo(data);
      if (role === "owner" && data.mfaVerified) {
        const team = await latest.current<Member[]>("/api/admin/team", { signal });
        if (!signal.aborted) setMembers(team.data);
      }
    }
    load().catch(() => {
      if (!signal.aborted) setMessage("Could not load access settings. Refresh and try again.");
    });
    return () => controller.abort();
  }, [role, version]);

  async function run(task: () => Promise<string | void>) {
    setBusy(true);
    setMessage("");
    try {
      const status = await task();
      if (status === undefined) return;
      setMessage(status);
      onUpdate();
      setVersion((v) => v + 1);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Please try again.");
    } finally {
      setBusy(false);
    }
  }

  function update(member: Member, action: "role" | "revoke" | "disable", role?: string) {
    if (
      !window.confirm(
        (action === "disable"
          ? "Disable access"
          : action === "role"
            ? "Change role to " + role
            : "Revoke sessions") +
          " for " +
          member.email +
          "? This signs them out and removes all trusted browsers.",
      )
    )
      return;
    void run(async () => {
      await request("/api/admin/team/" + member.id, {
        method: "PATCH",
        body: JSON.stringify({ action, role }),
      });
      if (invitation?.email === member.email) setInvitation(undefined);
      return "Staff access updated.";
    });
  }

  function selectVerification(action?: "verify" | "recovery-codes") {
    setPassword("");
    setCode("");
    setMessage("");
    setVerification(action);
  }

  function revokeDevice(id: string, current: boolean) {
    const target = id === "all" ? "all browsers" : "this browser";
    const warning = current ? " You’ll be signed out too." : "";
    if (!window.confirm("Remove trust and end sessions for " + target + "?" + warning)) return;
    void run(async () => {
      const { data } = await request<{ signedOut: boolean }>("/api/admin/security/devices/" + id, {
        method: "DELETE",
      });
      if (data.signedOut) return onSignedOut();
      return "Browser trust revoked.";
    });
  }

  return (
    <div className="studio-security">
      <article className="admin-panel">
        <div className="panel-heading">
          <h2>Account security</h2>
          <button disabled={busy} onClick={() => setVersion((v) => v + 1)}>
            Refresh
          </button>
        </div>
        <p>
          {email} · {role}
        </p>
        <p role="status">{busy ? "Updating…" : message}</p>
        {info &&
          (info.mfaVerified || info.trustedSignIn ? (
            <>
              <strong>Authenticator enabled</strong>
              {info.trustedSignIn && (
                <>
                  <p>
                    You signed in with a trusted browser. Verify your authenticator to change your password
                    {role === "owner" && " or manage staff"}.
                  </p>
                  {!verification && (
                    <button disabled={busy} onClick={() => selectVerification("verify")}>
                      Verify authenticator
                    </button>
                  )}
                </>
              )}
              {verification !== "verify" && (
                <div>
                  <h3>Recovery codes</h3>
                  <p>
                    {info.recoveryCodesRemaining
                      ? info.recoveryCodesRemaining +
                        (info.recoveryCodesRemaining === 1
                          ? " unused code remaining."
                          : " unused codes remaining.")
                      : "You have no recovery codes. Generate a set in case you lose your authenticator."}
                  </p>
                </div>
              )}
              {!verification ? (
                <button disabled={busy} onClick={() => selectVerification("recovery-codes")}>
                  {info.recoveryCodesRemaining ? "Replace recovery codes" : "Generate recovery codes"}
                </button>
              ) : (
                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    void run(async () => {
                      const { data } = await request<{ recoveryCodes?: string[] }>(
                        "/api/admin/security/" + verification,
                        {
                          method: "POST",
                          body: JSON.stringify({ currentPassword: password, code }),
                        },
                      );
                      selectVerification();
                      if (data.recoveryCodes) onCodes(data.recoveryCodes);
                      return data.recoveryCodes
                        ? "New recovery codes generated."
                        : "Authenticator verified for this session.";
                    });
                  }}
                >
                  {verification === "recovery-codes" && (
                    <p>
                      Generating ten new codes immediately invalidates any previous codes. You’ll see the new
                      set once.
                    </p>
                  )}
                  <label>
                    Confirm your password
                    <input
                      type="password"
                      autoComplete="current-password"
                      required
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                    />
                  </label>
                  <AuthenticatorFields code={code} onCode={setCode} />
                  <div className="studio-actions">
                    <button disabled={busy}>
                      {verification === "verify" ? "Verify for this session" : "Generate new codes"}
                    </button>
                    <button type="button" disabled={busy} onClick={() => selectVerification()}>
                      Cancel
                    </button>
                  </div>
                </form>
              )}
            </>
          ) : !info.mfaAvailable ? (
            <p>Set ADMIN_MFA_KEY on the API to enable authenticator setup and staff access.</p>
          ) : (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void run(async () => {
                  const { data } = await request<{
                    setupKey?: string;
                    enabled: boolean;
                    recoveryCodes?: string[];
                  }>("/api/admin/security/authenticator", {
                    method: "POST",
                    body: JSON.stringify({ currentPassword: password, code: code || undefined, trustDevice }),
                  });
                  setSetupKey(data.setupKey ?? "");
                  if (data.enabled) {
                    setPassword("");
                    setCode("");
                    if (data.recoveryCodes) onCodes(data.recoveryCodes);
                  }
                  return data.enabled
                    ? "Authenticator enabled. Other sessions have been signed out."
                    : "Confirm setup within ten minutes.";
                });
              }}
            >
              <h3>Two-step sign-in</h3>
              <label>
                Confirm your password
                <input
                  type="password"
                  value={password}
                  required
                  autoComplete="current-password"
                  onChange={(e) => setPassword(e.target.value)}
                />
              </label>
              {setupKey && (
                <>
                  <AuthenticatorFields setupKey={setupKey} code={code} onCode={setCode} />
                  <TrustBrowserField checked={trustDevice} onChange={setTrustDevice} />
                </>
              )}
              <button disabled={busy}>{setupKey ? "Confirm authenticator" : "Set up authenticator"}</button>
            </form>
          ))}
      </article>
      {info?.mfaVerified&&<Passkeys request={request}/>}
      {info && (info.mfaVerified || info.trustedSignIn) && (
        <article className="admin-panel">
          <div className="panel-heading">
            <h2>Trusted browsers</h2>
            {info.devices.length > 1 && (
              <button
                disabled={busy}
                onClick={() =>
                  revokeDevice(
                    "all",
                    info.devices.some((device) => device.current),
                  )
                }
              >
                Revoke all
              </button>
            )}
          </div>
          <p>
            Trusted browsers can sign in with your password for 30 days. Revoking trust ends their linked
            sessions.
          </p>
          {!info.devices.length && (
            <p>
              No trusted browsers. Select “Trust this browser” the next time you sign in with an
              authenticator.
            </p>
          )}
          {info.devices.map((device) => (
            <div className="studio-member" key={device.id}>
              <div>
                <strong>
                  {device.browser}
                  {device.current && " · This browser"}
                </strong>
                <p>
                  Last used {new Date(device.lastUsedAt).toLocaleString()} · Expires{" "}
                  {new Date(device.expiresAt).toLocaleString()}
                </p>
              </div>
              <button
                disabled={busy}
                onClick={() => revokeDevice(device.id, device.current)}
                aria-label={
                  "Revoke trust for " +
                  (device.current
                    ? "this browser"
                    : device.browser + " added " + new Date(device.createdAt).toLocaleString())
                }
              >
                Revoke trust
              </button>
            </div>
          ))}
        </article>
      )}
      <article className="admin-panel">
        <h2>Active sessions</h2>
        {!!info?.devices.length && (
          <p>
            Signing out a session keeps its browser trusted. Revoke trust above to require an authenticator
            next time.
          </p>
        )}
        {info?.sessions.map((session) => (
          <div className="studio-member" key={session.id}>
            <div>
              <strong>{session.current ? "This session" : "Other session"}</strong>
              <p>
                Started {new Date(session.createdAt).toLocaleString()} · Expires{" "}
                {new Date(session.expiresAt).toLocaleString()}
              </p>
            </div>
            {!session.current && (
              <button
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    await request("/api/admin/security/sessions/" + session.id, { method: "DELETE" });
                    return "Session revoked.";
                  })
                }
              >
                Sign out session
              </button>
            )}
          </div>
        ))}
      </article>
      {info && !info.trustedSignIn && children}
      {role === "owner" && (
        <article className="admin-panel">
          <h2>Staff access</h2>
          {!info?.mfaVerified ? (
            <p>
              {info?.trustedSignIn
                ? "Verify your authenticator above to manage staff."
                : "Enable your authenticator before adding staff."}
            </p>
          ) : (
            <>
              <p>
                Support handles customers, private order notes and Concierge. Fulfillment processes paid
                orders. Catalog manages products and collections.
              </p>
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  void run(async () => {
                    const { data } = await request<{ temporaryPassword: string }>("/api/admin/team", {
                      method: "POST",
                      body: JSON.stringify({ email: staffEmail.trim(), role: staffRole }),
                    });
                    setInvitation({ email: staffEmail.trim(), key: data.temporaryPassword });
                    setStaffEmail("");
                    return "Activation created. No email was sent.";
                  });
                }}
              >
                <label>
                  Staff email
                  <input
                    type="email"
                    required
                    value={staffEmail}
                    onChange={(e) => setStaffEmail(e.target.value)}
                  />
                </label>
                <label>
                  Staff role
                  <select value={staffRole} onChange={(e) => setStaffRole(e.target.value as StaffRole)}>
                    {roles}
                  </select>
                </label>
                <button disabled={busy || !!invitation}>Create staff activation</button>
              </form>
              {invitation && (
                <div className="studio-key" role="status">
                  Share this temporary password securely with {invitation.email}. It expires in 24 hours. They
                  will set a new password and connect an authenticator at sign-in.
                  <code>{invitation.key}</code>
                  <button onClick={() => setInvitation(undefined)}>Hide permanently</button>
                </div>
              )}
              {members.map((member) => (
                <div className="studio-member" key={member.id}>
                  <div>
                    <strong>{member.email}</strong>
                    <p>
                      {!member.enabled
                        ? "Disabled"
                        : member.activationExpires
                          ? "Activation expires " + new Date(member.activationExpires).toLocaleString()
                          : member.sessions + " active sessions"}
                    </p>
                  </div>
                  {member.enabled ? (
                    <div className="studio-actions">
                      <select
                        aria-label={"Role for " + member.email}
                        value={member.role}
                        disabled={busy}
                        onChange={(event) => update(member, "role", event.target.value)}
                      >
                        {roles}
                      </select>
                      <button disabled={busy} onClick={() => update(member, "revoke")}>
                        Sign out all
                      </button>
                      <button
                        disabled={busy}
                        className="admin-danger"
                        onClick={() => update(member, "disable")}
                      >
                        Disable
                      </button>
                    </div>
                  ) : (
                    <button
                      disabled={busy}
                      onClick={() => {
                        setStaffEmail(member.email);
                        setStaffRole(member.role);
                      }}
                    >
                      Prepare reactivation
                    </button>
                  )}
                </div>
              ))}
              <p role="status">{message}</p>
            </>
          )}
        </article>
      )}
    </div>
  );
}

export function TrustBrowserField({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label className="studio-trust">
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
      <span>
        Trust this browser for 30 days
        <small>Use only on a private device. Signing out keeps this browser trusted.</small>
      </span>
    </label>
  );
}

export function AuthenticatorFields({
  setupKey,
  code,
  onCode,
}: {
  setupKey?: string;
  code: string;
  onCode: (value: string) => void;
}) {
  return (
    <>
      {setupKey && (
        <div className="studio-key">
          Add a time-based account named Sekanae in your authenticator app. Enter this private setup key and
          keep a secure backup.
          <code>{setupKey}</code>
        </div>
      )}
      <label>
        Authenticator code
        <input
          inputMode="numeric"
          pattern="[0-9]{6}"
          maxLength={6}
          autoComplete="one-time-code"
          required
          value={code}
          onChange={(event) => onCode(event.target.value)}
        />
      </label>
    </>
  );
}
