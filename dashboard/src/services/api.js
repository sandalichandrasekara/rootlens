import axios from 'axios';
import * as demo from './demoApi';

// "https://api.example.com/", "https://api.example.com/api" and
// "https://api.example.com" all mean the same API.
const normalise = (url) => (url || '').trim().replace(/\/+$/, '').replace(/\/api$/, '');

const configuredUrl = normalise(process.env.REACT_APP_API_URL);

/**
 * Without a configured API, a production build (e.g. a static Vercel
 * deployment) runs the in-browser demo instead of calling an API that does
 * not exist. REACT_APP_DEMO=true forces it; development defaults to a local API.
 */
export const STANDALONE_DEMO = process.env.REACT_APP_DEMO === 'true'
  || (!configuredUrl && process.env.NODE_ENV === 'production');

export const API_BASE_URL = `${configuredUrl || 'http://localhost:8080'}/api`;

const http = axios.create({
  baseURL: API_BASE_URL,
  headers: { 'Content-Type': 'application/json' },
  timeout: 30000,
});

http.interceptors.response.use(
  (response) => response,
  (error) => Promise.reject({
    status: error.response?.status,
    message: error.response?.data?.message || error.message,
    data: error.response?.data,
    originalError: error,
  })
);

const live = {
  healthCheck: () => http.get('/health'),
  getMetrics: () => http.get('/metrics'),
  runRCA: () => http.post('/rca/run', {}),
  getLatestRCA: () => http.get('/rca/latest'),
  getRCAHistory: () => http.get('/rca/history'),
  getRCAStats: () => http.get('/rca/stats'),
  clearRCAHistory: () => http.delete('/rca/clear'),
  testRCA: (payload) => http.post('/rca/test', payload),
  generateWorkload: (payload) => http.post('/workload/generate', payload),
  purgeQueue: () => http.post('/workload/purge', {}),
};

const impl = STANDALONE_DEMO ? demo : live;

export const healthCheck = () => impl.healthCheck();
export const getMetrics = () => impl.getMetrics();
export const runRCA = () => impl.runRCA();
export const getLatestRCA = () => impl.getLatestRCA();
export const getRCAHistory = () => impl.getRCAHistory();
export const getRCAStats = () => impl.getRCAStats();
export const clearRCAHistory = () => impl.clearRCAHistory();
export const testRCA = (payload) => impl.testRCA(payload);
export const generateWorkload = (payload) => impl.generateWorkload(payload);
export const purgeQueue = () => impl.purgeQueue();
