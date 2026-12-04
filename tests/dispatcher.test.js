/* eslint-env jest */

jest.mock('knex', () => jest.fn());

const knexBuilder = require('knex');

const {defaultDispatcherOptions} = require('../build/constants');
const {PGDispatcher} = require('../build/dispatcher');

const activeDispatchers = [];

function createKnex(checkup) {
    const timeout = jest.fn(() => checkup());

    return {
        destroy: jest.fn(() => Promise.resolve()),
        raw: jest.fn(() => ({timeout})),
        timeout,
    };
}

function successfulCheckup(row, latency = 0) {
    return () =>
        new Promise((resolve) => {
            setTimeout(() => resolve({rows: [row]}), latency);
        });
}

function failedCheckup() {
    return Promise.reject(new Error('Proxy unavailable'));
}

function createDispatcher(clients, options = {}, onHealthcheck) {
    clients.forEach((client) => knexBuilder.mockImplementationOnce(() => client));

    const logger = {
        error: jest.fn(),
        info: jest.fn(),
    };
    const dispatcher = new PGDispatcher({
        connections: clients.map(
            (_, index) => `postgresql://user:password@database-${index}.example/db`,
        ),
        logger,
        options: {
            ...defaultDispatcherOptions,
            healthcheckInterval: 60_000,
            healthcheckTimeout: 100,
            ...options,
        },
        onHealthcheck,
    });

    activeDispatchers.push(dispatcher);

    return {dispatcher, logger};
}

function loggedErrorMessages(logger) {
    return logger.error.mock.calls.map(([, error]) => error.message);
}

afterEach(async () => {
    await Promise.all(activeDispatchers.splice(0).map((dispatcher) => dispatcher.terminate()));
});

describe('PGDispatcher topology modes', () => {
    test('isolated health checks establish routing without using the application pools', async () => {
        const unavailableApplicationPool = () =>
            Promise.reject(new Error('Application pool is exhausted'));
        const primary = createKnex(unavailableApplicationPool);
        const replica = createKnex(unavailableApplicationPool);
        const primaryHealthcheck = createKnex(successfulCheckup({pg_is_in_recovery: false}));
        const replicaHealthcheck = createKnex(successfulCheckup({pg_is_in_recovery: true}));

        knexBuilder.mockClear();
        knexBuilder
            .mockImplementationOnce(() => primary)
            .mockImplementationOnce(() => primaryHealthcheck)
            .mockImplementationOnce(() => replica)
            .mockImplementationOnce(() => replicaHealthcheck);
        const connections = ['postgresql://primary.example/db', 'postgresql://replica.example/db'];
        const dispatcher = new PGDispatcher({
            connections,
            logger: {info: jest.fn(), error: jest.fn()},
            options: {...defaultDispatcherOptions, isolateHealthcheck: true},
            knexOptions: {pool: {min: 2, max: 20}},
        });

        try {
            await dispatcher.ready();

            expect(dispatcher.primary).toBe(primary);
            expect(dispatcher.replica).toBe(replica);
            for (const [index, healthcheck] of [primaryHealthcheck, replicaHealthcheck].entries()) {
                expect(healthcheck.raw).toHaveBeenCalledTimes(1);
                expect(healthcheck.raw).toHaveBeenCalledWith('SELECT pg_is_in_recovery();');
                expect(knexBuilder).toHaveBeenNthCalledWith(
                    index * 2 + 2,
                    expect.objectContaining({
                        connection: connections[index],
                        pool: expect.objectContaining({min: 0, max: 1}),
                    }),
                );
            }
            expect(primary.raw).not.toHaveBeenCalled();
            expect(replica.raw).not.toHaveBeenCalled();
        } finally {
            await dispatcher.terminate();
        }

        for (const pool of [primary, primaryHealthcheck, replica, replicaHealthcheck]) {
            expect(pool.destroy).toHaveBeenCalledTimes(1);
        }
    });

    test('the default mode keeps the primary/replica health check and routing behavior', async () => {
        const primary = createKnex(successfulCheckup({pg_is_in_recovery: false}));
        const replica = createKnex(successfulCheckup({pg_is_in_recovery: true}));
        const {dispatcher} = createDispatcher([primary, replica]);

        await dispatcher.ready();

        expect(defaultDispatcherOptions.topologyMode).toBe('primary-replica');
        expect(primary.raw).toHaveBeenCalledWith('SELECT pg_is_in_recovery();');
        expect(replica.raw).toHaveBeenCalledWith('SELECT pg_is_in_recovery();');
        expect(dispatcher.primary).toBe(primary);
        expect(dispatcher.replica).toBe(replica);
    });

    test('the default mode emits primary/replica topology warnings', async () => {
        const firstPrimary = createKnex(successfulCheckup({pg_is_in_recovery: false}));
        const secondPrimary = createKnex(successfulCheckup({pg_is_in_recovery: false}));
        const {dispatcher, logger} = createDispatcher([firstPrimary, secondPrimary]);

        await dispatcher.ready();

        expect(dispatcher.primary).toBe(firstPrimary);
        expect(dispatcher.replica).toBe(firstPrimary);

        const errorMessages = loggedErrorMessages(logger);
        expect(errorMessages).toContain(
            'Multiple primary connections detected, something is wrong',
        );
        expect(errorMessages).toContain('No alive replica available, using master for read');
    });

    test('proxy mode routes both roles to the fastest healthy endpoint without topology warnings', async () => {
        const slowerProxy = createKnex(successfulCheckup({value: 1}, 30));
        const fasterProxy = createKnex(successfulCheckup({value: 1}, 5));
        const unhealthyProxy = createKnex(failedCheckup);
        const {dispatcher, logger} = createDispatcher([slowerProxy, fasterProxy, unhealthyProxy], {
            topologyMode: 'proxy',
        });

        await dispatcher.ready();

        for (const proxy of [slowerProxy, fasterProxy, unhealthyProxy]) {
            expect(proxy.raw).toHaveBeenCalledWith('SELECT 1;');
            expect(proxy.raw).not.toHaveBeenCalledWith('SELECT pg_is_in_recovery();');
        }
        expect(dispatcher.primary).toBe(fasterProxy);
        expect(dispatcher.replica).toBe(fasterProxy);

        const statusLog = logger.info.mock.calls.find(
            ([message]) => message === 'Database current status',
        );
        expect(statusLog[1].topologyMode).toBe('proxy');
        for (const connection of statusLog[1].connections) {
            expect(connection).not.toHaveProperty('primary');
        }

        const errorMessages = loggedErrorMessages(logger);
        expect(errorMessages).not.toContain(
            'Multiple primary connections detected, something is wrong',
        );
        expect(errorMessages).not.toContain('No alive replica available, using master for read');
    });

    test('the existing unavailable-database error is preserved when all proxies are unhealthy', async () => {
        const {dispatcher} = createDispatcher(
            [createKnex(failedCheckup), createKnex(failedCheckup)],
            {topologyMode: 'proxy'},
        );

        await dispatcher.ready();

        for (const connection of ['primary', 'replica']) {
            expect(() => dispatcher[connection]).toThrow(
                expect.objectContaining({
                    code: 'ERR_DB_NOT_AVAILABLE',
                    message: 'No connections available',
                }),
            );
        }
    });
});

describe('PGDispatcher healthcheck status logging', () => {
    test('logs database status by default', async () => {
        const {dispatcher, logger} = createDispatcher([
            createKnex(successfulCheckup({pg_is_in_recovery: false})),
        ]);

        await dispatcher.ready();
        await new Promise((resolve) => setImmediate(resolve));

        expect(defaultDispatcherOptions.suppressHealthcheckStatusLogs).toBe(false);
        expect(logger.info).toHaveBeenCalledWith(
            'Database current status',
            expect.objectContaining({connections: expect.any(Array)}),
        );
    });

    test('suppresses database status while preserving healthcheck errors', async () => {
        const {dispatcher, logger} = createDispatcher([createKnex(failedCheckup)], {
            suppressHealthcheckStatusLogs: true,
        });

        await dispatcher.ready();
        await new Promise((resolve) => setImmediate(resolve));

        expect(logger.info).not.toHaveBeenCalled();
        expect(loggedErrorMessages(logger)).toContain('Proxy unavailable');
    });
});

describe('PGDispatcher healthcheck callback', () => {
    test('reports a snapshot for every primary and replica connection', async () => {
        const onHealthcheck = jest.fn();
        const primary = createKnex(successfulCheckup({pg_is_in_recovery: false}));
        const replica = createKnex(successfulCheckup({pg_is_in_recovery: true}));
        const unavailable = createKnex(failedCheckup);
        const {dispatcher, logger} = createDispatcher(
            [primary, replica, unavailable],
            {},
            onHealthcheck,
        );

        await dispatcher.ready();
        await new Promise((resolve) => setImmediate(resolve));

        expect(onHealthcheck).toHaveBeenCalledWith({
            topologyMode: 'primary-replica',
            connections: [
                {
                    host: 'database-0.example',
                    role: 'primary',
                    healthy: true,
                    latency: expect.any(Number),
                },
                {
                    host: 'database-1.example',
                    role: 'replica',
                    healthy: true,
                    latency: expect.any(Number),
                },
                {
                    host: 'database-2.example',
                    role: 'unknown',
                    healthy: false,
                    latency: expect.any(Number),
                },
            ],
        });

        const statusLog = logger.info.mock.calls.find(
            ([message]) => message === 'Database current status',
        );
        expect(statusLog[1].connections).toEqual([
            expect.objectContaining({host: 'database-0.example', primary: true}),
            expect.objectContaining({host: 'database-1.example', primary: false}),
            expect.objectContaining({host: 'database-2.example', primary: false}),
        ]);
    });

    test('reports proxy status without primary/replica roles when status logs are suppressed', async () => {
        const onHealthcheck = jest.fn();
        const {dispatcher, logger} = createDispatcher(
            [createKnex(successfulCheckup({value: 1}))],
            {suppressStatusLogs: true, topologyMode: 'proxy'},
            onHealthcheck,
        );

        await dispatcher.ready();
        await new Promise((resolve) => setImmediate(resolve));

        expect(logger.info).not.toHaveBeenCalled();
        expect(onHealthcheck).toHaveBeenCalledWith({
            topologyMode: 'proxy',
            connections: [
                {
                    host: 'database-0.example',
                    healthy: true,
                    latency: expect.any(Number),
                },
            ],
        });
        expect(onHealthcheck.mock.calls[0][0].connections[0]).not.toHaveProperty('role');
    });

    test('isolates callback errors from database routing', async () => {
        const callbackError = new Error('Healthcheck consumer failed');
        const onHealthcheck = jest.fn(() => {
            throw callbackError;
        });
        const primary = createKnex(successfulCheckup({pg_is_in_recovery: false}));
        const {dispatcher, logger} = createDispatcher([primary], {}, onHealthcheck);

        await dispatcher.ready();
        await new Promise((resolve) => setImmediate(resolve));

        expect(dispatcher.primary).toBe(primary);
        expect(logger.error).toHaveBeenCalledWith('PGDispatcher error', callbackError, undefined);
    });

    test('does not notify after termination starts', async () => {
        let finishCheckup;
        const checkup = () =>
            new Promise((resolve) => {
                finishCheckup = resolve;
            });
        const onHealthcheck = jest.fn();
        const {dispatcher} = createDispatcher([createKnex(checkup)], {}, onHealthcheck);

        await new Promise((resolve) => setImmediate(resolve));
        await dispatcher.terminate();
        finishCheckup({rows: [{pg_is_in_recovery: false}]});
        await new Promise((resolve) => setImmediate(resolve));

        expect(onHealthcheck).not.toHaveBeenCalled();
    });
});

describe('PGDispatcher healthcheck timer cleanup', () => {
    beforeEach(() => {
        jest.useFakeTimers();
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    test.each(['success', 'failure'])(
        'clears healthcheck deadlines after query %s and termination',
        async (result) => {
            const checkup =
                result === 'success'
                    ? () => Promise.resolve({rows: [{pg_is_in_recovery: false}]})
                    : failedCheckup;
            const {dispatcher} = createDispatcher([createKnex(checkup)]);

            await dispatcher.ready();
            await dispatcher.terminate();

            expect(jest.getTimerCount()).toBe(0);
        },
    );

    test('retains the deadline for a healthcheck that never completes', async () => {
        const {dispatcher} = createDispatcher([createKnex(() => new Promise(() => {}))]);
        const ready = dispatcher.ready();

        await jest.advanceTimersByTimeAsync(110);
        await ready;

        expect(() => dispatcher.primary).toThrow(
            expect.objectContaining({code: 'ERR_DB_NOT_AVAILABLE'}),
        );
        await dispatcher.terminate();
        expect(jest.getTimerCount()).toBe(0);
    });
});

describe('PGDispatcher fastest balancing', () => {
    beforeEach(() => {
        jest.useFakeTimers();
    });

    afterEach(() => {
        jest.restoreAllMocks();
        jest.useRealTimers();
    });

    test('reports unavailability even while a proxy selection is cached', async () => {
        const proxy = createKnex(() => Promise.resolve({rows: [{value: 1}]}));
        const {dispatcher} = createDispatcher([proxy], {topologyMode: 'proxy'});

        await dispatcher.ready();
        expect(dispatcher.replica).toBe(proxy);

        // A probe updates availability before the healthcheck clears the cached selection.
        dispatcher.connections[0].healthy = false;

        for (const role of ['primary', 'replica']) {
            expect(() => dispatcher[role]).toThrow(
                expect.objectContaining({code: 'ERR_DB_NOT_AVAILABLE'}),
            );
        }
    });

    test('falls back to primary when the cached replica is the last one to become unavailable', async () => {
        const primary = createKnex(successfulCheckup({pg_is_in_recovery: false}));
        const replica = createKnex(successfulCheckup({pg_is_in_recovery: true}));
        const {dispatcher} = createDispatcher([primary, replica]);

        const ready = dispatcher.ready();
        await jest.advanceTimersByTimeAsync(1);
        await ready;
        expect(dispatcher.replica).toBe(replica);

        dispatcher.connections[1].healthy = false;

        expect(dispatcher.replica).toBe(primary);
    });

    test.each(['primary-replica', 'proxy'])(
        'replaces an unavailable cached endpoint before the check completes in %s mode',
        async (topologyMode) => {
            const row = topologyMode === 'proxy' ? {value: 1} : {pg_is_in_recovery: true};
            const live = createKnex(successfulCheckup(row, 5));
            const failed = createKnex(successfulCheckup(row, 2));
            const {dispatcher} = createDispatcher([live, failed], {
                topologyMode,
                healthcheckInterval: 100,
            });

            const ready = dispatcher.ready();
            await jest.advanceTimersByTimeAsync(5);
            await ready;
            expect(dispatcher.replica).toBe(failed);

            failed.timeout.mockImplementation(failedCheckup);
            await jest.advanceTimersByTimeAsync(96);

            expect(dispatcher.replica).toBe(live);
        },
    );

    test.each(['primary-replica', 'proxy'])(
        'chooses within the latency window after each completed check in %s mode',
        async (topologyMode) => {
            const random = jest.spyOn(Math, 'random').mockReturnValue(0.99);
            const row = topologyMode === 'proxy' ? {value: 1} : {pg_is_in_recovery: true};
            const clients = [12, 22, 23].map((latency) =>
                createKnex(successfulCheckup(row, latency)),
            );
            const {dispatcher} = createDispatcher(clients, {
                topologyMode,
                healthcheckInterval: 100,
                latencyToleranceMs: 10,
            });

            const ready = dispatcher.ready();
            await jest.advanceTimersByTimeAsync(23);
            await ready;

            expect(dispatcher.replica).toBe(clients[1]);
            if (topologyMode === 'proxy') {
                expect(dispatcher.primary).toBe(clients[1]);
            }
            expect(random).toHaveBeenCalledTimes(1);

            random.mockReturnValue(0);
            await jest.advanceTimersByTimeAsync(89);
            expect(dispatcher.replica).toBe(clients[1]);

            await jest.advanceTimersByTimeAsync(11);
            expect(dispatcher.replica).toBe(clients[0]);
            expect(random).toHaveBeenCalledTimes(2);
        },
    );

    test('only equally fast replicas are eligible when the window is omitted', async () => {
        jest.spyOn(Math, 'random').mockReturnValue(0.99);
        const replicas = [12, 12, 13].map((latency) =>
            createKnex(successfulCheckup({pg_is_in_recovery: true}, latency)),
        );
        const {dispatcher} = createDispatcher(replicas);

        const ready = dispatcher.ready();
        await jest.advanceTimersByTimeAsync(13);
        await ready;

        expect(dispatcher.replica).toBe(replicas[1]);
    });
});
