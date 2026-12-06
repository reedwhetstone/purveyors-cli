import { afterEach, describe, it, expect, vi } from 'vitest';
import type { ClassifyRoastInput, ClassifyRoastResult } from '../src/lib/cherry.js';

describe('Cherry package compatibility', () => {
  it('keeps the deprecated AI entrypoint as an exact re-export', async () => {
    const [cherry, legacyAi] = await Promise.all([
      import('../src/lib/cherry.js'),
      import('../src/lib/ai.js'),
    ]);

    expect(legacyAi.classifyRoast).toBe(cherry.classifyRoast);
  });
});

// ─── Type validation ──────────────────────────────────────────────────────────

describe('ClassifyRoastInput type shape', () => {
  it('accepts minimal input with only title', () => {
    const input: ClassifyRoastInput = {
      alogMetadata: { title: 'Ethiopia Guji 01' },
      inventory: [],
    };
    expect(input.alogMetadata.title).toBe('Ethiopia Guji 01');
  });

  it('accepts full metadata fields', () => {
    const input: ClassifyRoastInput = {
      alogMetadata: {
        title: 'Ethiopia Guji',
        roastertype: 'Aillio Bullet R1',
        beans: 'Ethiopia Guji Buku',
        roastingnotes: 'Light roast, floral',
        weight: [200, 170, 'g'],
      },
      inventory: [
        { id: 1, coffee_name: 'Ethiopia Guji Buku', origin: 'Ethiopia', processing: 'natural' },
      ],
    };
    expect(input.alogMetadata.weight).toEqual([200, 170, 'g']);
    expect(input.inventory[0].id).toBe(1);
  });

  it('accepts inventory without optional fields', () => {
    const input: ClassifyRoastInput = {
      alogMetadata: { title: 'Test Roast' },
      inventory: [{ id: 42, coffee_name: 'Mystery Bean' }],
    };
    expect(input.inventory[0].origin).toBeUndefined();
    expect(input.inventory[0].processing).toBeUndefined();
  });

  it('accepts canonical raw Artisan source', () => {
    const input: ClassifyRoastInput = {
      artisanSource: {
        fileName: 'ethiopia-guji.alog',
        fileContent: '{"title":"Ethiopia Guji"}',
      },
      inventory: [{ id: 42, coffee_name: 'Ethiopia Guji' }],
    };
    expect(input.artisanSource.fileContent).toContain('Ethiopia Guji');
  });
});

// ─── Response parsing ─────────────────────────────────────────────────────────

describe('ClassifyRoastResult parsing', () => {
  it('parses a valid match response', () => {
    const raw: ClassifyRoastResult = {
      match: {
        inventoryId: 7,
        coffeeName: 'Ethiopia Guji Buku',
        confidence: 95,
        reasoning: 'Title and beans field both reference Ethiopia Guji.',
      },
    };
    expect(raw.match).not.toBeNull();
    expect(raw.match!.inventoryId).toBe(7);
    expect(raw.match!.confidence).toBe(95);
  });

  it('parses a null match response', () => {
    const raw: ClassifyRoastResult = { match: null };
    expect(raw.match).toBeNull();
  });

  it('handles malformed response gracefully via type widening', () => {
    // Simulate what happens if the API returns unexpected shape
    const raw = { match: null } as ClassifyRoastResult;
    expect(() => raw.match?.inventoryId).not.toThrow();
  });
});

// ─── Confidence threshold logic ───────────────────────────────────────────────

describe('confidence threshold logic', () => {
  /** Mirrors the threshold check in watch.ts runAutoMatch */
  function shouldAutoImport(confidence: number): boolean {
    return confidence >= 50;
  }

  it('auto-imports at exactly 50% confidence', () => {
    expect(shouldAutoImport(50)).toBe(true);
  });

  it('auto-imports above 50% confidence', () => {
    expect(shouldAutoImport(95)).toBe(true);
    expect(shouldAutoImport(51)).toBe(true);
  });

  it('marks as needs-review below 50% confidence', () => {
    expect(shouldAutoImport(49)).toBe(false);
    expect(shouldAutoImport(0)).toBe(false);
    expect(shouldAutoImport(30)).toBe(false);
  });

  it('handles edge values at boundary', () => {
    expect(shouldAutoImport(50)).toBe(true);
    expect(shouldAutoImport(49)).toBe(false);
  });
});

// ─── classifyRoast SDK contract ──────────────────────────────────────────────

describe('classifyRoast SDK contract', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.PARCHMENT_API_BASE_URL;
    delete process.env.PURVEYORS_BASE_URL;
  });

  it('passes a blend result through and omits it for single-coffee responses', async () => {
    const { classifyRoast } = await import('../src/lib/cherry.js');
    const blend = {
      components: [
        { inventoryId: 1, coffeeName: 'A', percent: 50 },
        { inventoryId: 2, coffeeName: 'B', percent: 50 },
      ],
      confidence: 80,
      reasoning: 'r',
      percentSource: 'even',
    };
    const match = { inventoryId: 1, coffeeName: 'A', confidence: 80, reasoning: 'r' };
    const respond = (body: unknown) =>
      vi.fn().mockImplementation(
        async () =>
          new Response(JSON.stringify(body), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })
      );
    const input = { alogMetadata: { title: 'Test' }, inventory: [] };
    const client = authenticatedClient() as unknown as Parameters<typeof classifyRoast>[0];

    vi.stubGlobal('fetch', respond({ match, blend }));
    expect((await classifyRoast(client, input)).blend).toEqual(blend);
    vi.stubGlobal('fetch', respond({ match }));
    expect(await classifyRoast(client, input)).toEqual({ match });
  });

  it('does not route the canonical classifier through the legacy web-base override', async () => {
    const { classifyRoast } = await import('../src/lib/cherry.js');
    process.env.PURVEYORS_BASE_URL = 'https://www.purveyors.example.test';
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ match: null }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    vi.stubGlobal('fetch', mockFetch);

    await classifyRoast(authenticatedClient() as unknown as Parameters<typeof classifyRoast>[0], {
      alogMetadata: { title: 'Test' },
      inventory: [],
    });

    const request = mockFetch.mock.calls[0][0] as Request;
    expect(request.url).toBe('https://api.purveyors.io/v1/roasts/classify');
  });

  function authenticatedClient() {
    return {
      getSession: vi.fn().mockResolvedValue({
        data: { session: { apiKey: 'mock-token' } },
      }),
    };
  }

  it('preserves the unauthenticated-session error', async () => {
    const { classifyRoast } = await import('../src/lib/cherry.js');

    const mockCredentialContext = {
      getSession: vi.fn().mockResolvedValue({ data: { session: null } }),
    } as unknown as Parameters<typeof classifyRoast>[0];

    await expect(
      classifyRoast(mockCredentialContext, {
        alogMetadata: { title: 'Test' },
        inventory: [],
      })
    ).rejects.toThrow('Not authenticated');
  });

  it('posts normalized input to the canonical SDK URL with the session bearer token', async () => {
    const { classifyRoast } = await import('../src/lib/cherry.js');
    process.env.PARCHMENT_API_BASE_URL = 'https://parchment.example.test/';
    const expectedResult: ClassifyRoastResult = {
      match: {
        inventoryId: 3,
        coffeeName: 'Colombia Huila',
        confidence: 82,
        reasoning: 'Title mentions Colombia, inventory has Colombia Huila.',
      },
    };

    const mockFetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(expectedResult), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    vi.stubGlobal('fetch', mockFetch);
    const input: ClassifyRoastInput = {
      alogMetadata: { title: 'colombia-02.alog', filename: 'colombia-02.alog' },
      inventory: [{ id: 3, coffee_name: 'Colombia Huila', origin: 'Colombia' }],
    };

    const result = await classifyRoast(
      authenticatedClient() as unknown as Parameters<typeof classifyRoast>[0],
      input
    );

    const request = mockFetch.mock.calls[0][0] as Request;
    expect(request.url).toBe('https://parchment.example.test/v1/roasts/classify');
    expect(request.method).toBe('POST');
    expect(request.headers.get('authorization')).toBe('Bearer mock-token');
    expect(request.headers.get('content-type')).toContain('application/json');
    await expect(request.clone().json()).resolves.toEqual(input);
    expect(result).toEqual(expectedResult);
  });

  it('forwards raw Artisan source without rewriting its content', async () => {
    const { classifyRoast } = await import('../src/lib/cherry.js');
    process.env.PARCHMENT_API_BASE_URL = 'https://parchment.example.test/';
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ match: null }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    vi.stubGlobal('fetch', mockFetch);

    const fileContent = "{'title':'Roaster Scope', 'roastingnotes':' keep spacing '}\n";
    await classifyRoast(authenticatedClient() as unknown as Parameters<typeof classifyRoast>[0], {
      artisanSource: { fileName: ' roast.alog ', fileContent },
      inventory: [{ id: 7, coffee_name: ' Test Coffee ' }],
    });

    const request = mockFetch.mock.calls[0][0] as Request;
    await expect(request.clone().json()).resolves.toEqual({
      artisanSource: { fileName: 'roast.alog', fileContent },
      inventory: [{ id: 7, coffee_name: 'Test Coffee' }],
    });
  });

  it('normalizes blank Artisan fields and malformed optional metadata before classification', async () => {
    const { classifyRoast } = await import('../src/lib/cherry.js');
    process.env.PARCHMENT_API_BASE_URL = 'https://parchment.example.test/';
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ match: null }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    vi.stubGlobal('fetch', mockFetch);

    await classifyRoast(authenticatedClient() as unknown as Parameters<typeof classifyRoast>[0], {
      alogMetadata: {
        title: '   ',
        filename: ' pineapple_20260722.alog ',
        roastertype: '',
        beans: '  ',
        roastingnotes: '',
        weight: [500, 430, ''] as [number, number, string],
      },
      inventory: [
        { id: 7, coffee_name: ' Pineapple Co-Ferment ', origin: '', processing: ' Natural ' },
      ],
    });

    const request = mockFetch.mock.calls[0][0] as Request;
    await expect(request.clone().json()).resolves.toEqual({
      alogMetadata: {
        title: 'pineapple_20260722.alog',
        filename: 'pineapple_20260722.alog',
      },
      inventory: [{ id: 7, coffee_name: 'Pineapple Co-Ferment', processing: 'Natural' }],
    });
  });

  it('rejects a blank title locally when no filename fallback is available', async () => {
    const { classifyRoast } = await import('../src/lib/cherry.js');
    const mockFetch = vi.fn();
    vi.stubGlobal('fetch', mockFetch);

    await expect(
      classifyRoast(authenticatedClient() as unknown as Parameters<typeof classifyRoast>[0], {
        alogMetadata: { title: '  ' },
        inventory: [{ id: 1, coffee_name: 'Coffee' }],
      })
    ).rejects.toThrow('alogMetadata.title and filename cannot both be blank');
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('caps prompt-facing strings and inventory while omitting non-finite weight values', async () => {
    const { classifyRoast } = await import('../src/lib/cherry.js');
    process.env.PARCHMENT_API_BASE_URL = 'https://parchment.example.test/';
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ match: null }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    vi.stubGlobal('fetch', mockFetch);

    await classifyRoast(authenticatedClient() as unknown as Parameters<typeof classifyRoast>[0], {
      alogMetadata: {
        title: 't'.repeat(501),
        filename: 'f'.repeat(501),
        roastertype: 'r'.repeat(501),
        beans: 'b'.repeat(501),
        roastingnotes: 'n'.repeat(2_001),
        weight: [Number.NaN, 430, 'grams'] as [number, number, string],
      },
      inventory: Array.from({ length: 101 }, (_, index) => ({
        id: index + 1,
        coffee_name: 'c'.repeat(501),
        origin: 'o'.repeat(501),
        processing: 'p'.repeat(501),
      })),
    });

    const request = mockFetch.mock.calls[0][0] as Request;
    const body = (await request.clone().json()) as ClassifyRoastInput;
    expect(body.alogMetadata.title).toHaveLength(500);
    expect(body.alogMetadata.filename).toHaveLength(500);
    expect(body.alogMetadata.roastertype).toHaveLength(500);
    expect(body.alogMetadata.beans).toHaveLength(500);
    expect(body.alogMetadata.roastingnotes).toHaveLength(2_000);
    expect(body.alogMetadata).not.toHaveProperty('weight');
    expect(body.inventory).toHaveLength(100);
    expect(body.inventory[0].coffee_name).toHaveLength(500);
    expect(body.inventory[0].origin).toHaveLength(500);
    expect(body.inventory[0].processing).toHaveLength(500);
  });

  it.each([
    [403, 'Roast classification requires a member account or a paid API plan'],
    [429, 'Roast classification rate limit exceeded'],
    [503, 'Roast classification provider is unavailable'],
  ])('propagates the canonical API error envelope for HTTP %i', async (status, message) => {
    const { classifyRoast } = await import('../src/lib/cherry.js');
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: { message } }), {
          status,
          headers: { 'Content-Type': 'application/json' },
        })
      )
    );

    await expect(
      classifyRoast(authenticatedClient() as unknown as Parameters<typeof classifyRoast>[0], {
        alogMetadata: { title: 'Test' },
        inventory: [],
      })
    ).rejects.toThrow(message);
  });

  it('lets network errors propagate for watch mode to mark as needs-review', async () => {
    const { classifyRoast } = await import('../src/lib/cherry.js');
    const mockFetch = vi.fn().mockRejectedValue(new Error('network error'));
    vi.stubGlobal('fetch', mockFetch);

    await expect(
      classifyRoast(authenticatedClient() as unknown as Parameters<typeof classifyRoast>[0], {
        alogMetadata: { title: 'Test' },
        inventory: [],
      })
    ).rejects.toThrow('network error');
  });
});

// ─── ImportRecord with AI fields ─────────────────────────────────────────────

describe('ImportRecord aiMatch field', () => {
  it('can hold a complete aiMatch result', () => {
    // Type-level check: ImportRecord accepts aiMatch
    type ImportRecord = {
      fileName: string;
      roastId: number | null;
      batchName: string;
      status: 'success' | 'failed' | 'needs-review';
      error?: string;
      importedAt: string;
      aiMatch?: {
        coffeeName: string;
        confidence: number;
        reasoning: string;
      };
    };

    const rec: ImportRecord = {
      fileName: 'ethiopia-guji-01.alog',
      roastId: 456,
      batchName: 'Ethiopia Guji #1',
      status: 'success',
      importedAt: new Date().toISOString(),
      aiMatch: {
        coffeeName: 'Ethiopia Guji Buku',
        confidence: 95,
        reasoning: 'Direct match on beans field.',
      },
    };

    expect(rec.aiMatch!.confidence).toBe(95);
    expect(rec.aiMatch!.coffeeName).toBe('Ethiopia Guji Buku');
  });

  it('can hold a needs-review record with low confidence aiMatch', () => {
    type ImportRecord = {
      fileName: string;
      roastId: number | null;
      batchName: string;
      status: 'success' | 'failed' | 'needs-review';
      error?: string;
      importedAt: string;
      aiMatch?: {
        coffeeName: string;
        confidence: number;
        reasoning: string;
      };
    };

    const rec: ImportRecord = {
      fileName: 'mystery-03.alog',
      roastId: null,
      batchName: 'Roast #3',
      status: 'needs-review',
      error: 'Low AI confidence (30%)',
      importedAt: new Date().toISOString(),
      aiMatch: {
        coffeeName: 'Unknown Bean',
        confidence: 30,
        reasoning: 'No clear match found.',
      },
    };

    expect(rec.status).toBe('needs-review');
    expect(rec.roastId).toBeNull();
    expect(rec.aiMatch!.confidence).toBe(30);
  });

  it('is optional — records without AI match are valid', () => {
    type ImportRecord = {
      fileName: string;
      roastId: number | null;
      batchName: string;
      status: 'success' | 'failed' | 'needs-review';
      error?: string;
      importedAt: string;
      aiMatch?: {
        coffeeName: string;
        confidence: number;
        reasoning: string;
      };
    };

    const rec: ImportRecord = {
      fileName: 'roast.alog',
      roastId: 100,
      batchName: 'Test #1',
      status: 'success',
      importedAt: new Date().toISOString(),
    };

    expect(rec.aiMatch).toBeUndefined();
  });
});
