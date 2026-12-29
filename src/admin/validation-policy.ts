import { z } from "zod";

// Load before the shared schemas. The storefront CSP disallows dynamic code.
z.config({ jitless: true });
