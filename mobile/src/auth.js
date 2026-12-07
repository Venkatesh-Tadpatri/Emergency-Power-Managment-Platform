import * as SecureStore from "expo-secure-store";

const TOKEN_KEY = "cpc_access_token";
const EMAIL_KEY = "cpc_auth_email";

export async function saveToken(token, email = "") {
  await SecureStore.setItemAsync(TOKEN_KEY, token);
  if (email) await SecureStore.setItemAsync(EMAIL_KEY, email);
}

export const readToken = () => SecureStore.getItemAsync(TOKEN_KEY);
export async function clearToken() { await SecureStore.deleteItemAsync(TOKEN_KEY); await SecureStore.deleteItemAsync(EMAIL_KEY); }
