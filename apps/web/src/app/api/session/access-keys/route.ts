import { deleteAccessKey, getAccessKeys, postAccessKey } from "@/lib/session/session-routes";
export const GET = getAccessKeys;
export const POST = postAccessKey;
export const DELETE = deleteAccessKey;
