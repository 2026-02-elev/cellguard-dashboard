import api from "./client";
import { mockCells } from "./mockData";

const USE_MOCK = true;

export const getCurrentCells = () =>
  USE_MOCK
    ? Promise.resolve({ data: { cells: mockCells } })
    : api.get("/cells/current");

export const getCellTrend = (id, from, to) =>
  api.get(`/cells/${id}/trend`, { params: { from, to } });

export const getCellRul = (id) => api.get(`/cells/${id}/rul`);

export const getEvents = (params = {}) => api.get("/events", { params });

export const approveAction = (cellId) =>
  api.post("/actions/approve", { cellId });

export const checkHealth = () => api.get("/health");