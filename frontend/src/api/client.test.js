import axios from 'axios';
import MockAdapter from 'axios-mock-adapter';
import api, { refreshClient } from './client';

describe('API Client Interceptor', () => {
    let mockApi;
    let mockRefresh;

    beforeEach(() => {
        // Mock the api instance where interceptors are attached
        mockApi = new MockAdapter(api);
        // Mock the refreshClient instance used inside the interceptor
        mockRefresh = new MockAdapter(refreshClient);
    });

    afterEach(() => {
        mockApi.restore();
        mockRefresh.restore();
    });

    test('normalizes legacy /api prefix in request paths', async () => {
        mockApi.onGet('/dashboard/summary').replyOnce(200, { ok: true });

        const response = await api.get('/api/dashboard/summary');

        expect(response.status).toBe(200);
        expect(response.data).toEqual({ ok: true });
    });

    test('retries request on 401 and successful refresh', async () => {
        // 1. Initial request fails with 401
        mockApi.onGet('/protected').replyOnce(401);

        // 2. Refresh request succeeds
        mockRefresh.onPost('/auth/refresh').reply(200);

        // 3. Retry request succeeds
        mockApi.onGet('/protected').replyOnce(200, { data: 'success' });

        // Execute request
        const response = await api.get('/protected');

        expect(response.status).toBe(200);
        expect(response.data).toEqual({ data: 'success' });

        // Verify refresh was called
        expect(mockRefresh.history.post.length).toBe(1);
        expect(mockRefresh.history.post[0].url).toBe('/auth/refresh');
    });

    test('completes every request that was waiting for the same refresh', async () => {
        mockApi.onGet('/first').replyOnce(401);
        mockApi.onGet('/second').replyOnce(401);
        mockApi.onGet('/first').reply(200, { data: 'first' });
        mockApi.onGet('/second').reply(200, { data: 'second' });
        mockRefresh.onPost('/auth/refresh').reply(
            () => new Promise((resolve) => setTimeout(() => resolve([200]), 50))
        );

        const [first, second] = await Promise.all([api.get('/first'), api.get('/second')]);

        expect(first.data).toEqual({ data: 'first' });
        expect(second.data).toEqual({ data: 'second' });
        expect(mockRefresh.history.post).toHaveLength(1);
    });

    test('rejects request on 401 and failed refresh', async () => {
        // 1. Initial request fails with 401
        mockApi.onGet('/protected').replyOnce(401);

        // 2. Refresh request fails
        mockRefresh.onPost('/auth/refresh').reply(401);

        // Execute request expecting rejection
        await expect(api.get('/protected')).rejects.toThrow();

        // Refresh was attempted once, then the client signs out silently.
        const urls = mockRefresh.history.post.map((req) => req.url);
        expect(urls.filter((url) => url === '/auth/refresh')).toHaveLength(1);
        expect(urls).toContain('/auth/logout');
    });
});