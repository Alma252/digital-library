import client from "./client.js";
import { USE_MOCK } from "./config.js";
import * as mock from "./mock/handlers.js";
import { getRefreshToken } from "./tokens.js";

// همه توابع «داده» را برمی‌گردانند (نه پاسخ کامل axios)، چه mock باشد چه واقعی.
const data = (request) => request.then((response) => response.data);

export const login = (body) =>
  USE_MOCK ? mock.login(body) : data(client.post("/auth/login/", body));

export const register = (body) =>
  USE_MOCK ? mock.register(body) : data(client.post("/auth/register/", body));

export const me = () => (USE_MOCK ? mock.me() : data(client.get("/auth/me/")));

export const updateMe = (body) =>
  USE_MOCK ? mock.updateMe(body) : data(client.patch("/auth/me/", body));

export const getAvatar = () =>
  USE_MOCK ? mock.getAvatar() : data(client.get("/auth/me/avatar/", { responseType: "blob" }));

export const uploadAvatar = (file) => {
  if (USE_MOCK) return mock.uploadAvatar(file);
  const body = new FormData();
  body.append("avatar", file);
  return data(client.put("/auth/me/avatar/", body));
};

export const deleteAvatar = () =>
  USE_MOCK ? mock.deleteAvatar() : client.delete("/auth/me/avatar/").then(() => undefined);

export const logout = () => {
  const body = { refresh: getRefreshToken() };
  return USE_MOCK
    ? mock.logout(body)
    : client.post("/auth/logout/", body).then(() => undefined);
};

export const changePassword = (body) =>
  USE_MOCK
    ? Promise.reject(new Error("تغییر رمز در حالت Mock پشتیبانی نمی‌شود."))
    : client.post("/auth/change-password/", body).then(() => undefined);
