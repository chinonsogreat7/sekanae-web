import { sessionFetch } from "./session";
import { getApiBaseUrl } from "./config";
export async function commerce<T>(path: string, body?: unknown): Promise<T> {
  const response = await sessionFetch(
    getApiBaseUrl() + "/api/" + path,
    body === undefined
      ? {}
      : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) },
  );
  if (!response.ok) throw new Error("Request failed");
  return (await response.json()).data;
}
