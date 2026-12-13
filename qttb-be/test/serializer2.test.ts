import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
    ObjectSerializer,
    StringSerializer,
    NumberSerializer,
    FloatSerializer,
    BooleanSerializer,
    ArrayFieldSerializer,
    MissingValueError,
    ValueValidationError,
    TransformError,
} from '../config/lib/serializer';
import type { InferOutput } from '../config/lib/serializer';

// ─── helpers ─────────────────────────────────────────────────────────────────

async function assertRejects<E extends Error>(
    fn: () => Promise<unknown>,
    ErrorClass: abstract new (...a: never[]) => E,
    msgIncludes?: string,
) {
    try {
        await fn();
        assert.fail(`Expected ${ErrorClass.name} to be thrown`);
    } catch (err) {
        assert.ok(
            err instanceof ErrorClass,
            `Expected ${ErrorClass.name}, got ${(err as Error).constructor.name}: ${(err as Error).message}`,
        );
        if (msgIncludes) {
            assert.ok(
                (err as Error).message.includes(msgIncludes),
                `Expected message to include "${msgIncludes}", got: "${(err as Error).message}"`,
            );
        }
    }
}

// ─── StringSerializer ─────────────────────────────────────────────────────────

describe('StringSerializer', () => {
    it('passes a valid string', async () => {
        const s = new StringSerializer();
        assert.equal(await s.validate('hello', 'name'), 'hello');
    });

    it('coerces non-string to string', async () => {
        const s = new StringSerializer();
        assert.equal(await s.validate(42, 'n'), '42');
        assert.equal(await s.validate(true, 'n'), 'true');
    });

    it('returns undefined for missing non-required field', async () => {
        const s = new StringSerializer({ required: false });
        assert.equal(await s.validate(undefined, 'n'), undefined);
        assert.equal(await s.validate(null, 'n'), undefined);
    });

    it('throws MissingValueError for required missing field', async () => {
        const s = new StringSerializer({ required: true });
        await assertRejects(() => s.validate(undefined, 'n'), MissingValueError);
        await assertRejects(() => s.validate(null, 'n'), MissingValueError);
    });

    it('uses defaultValue when missing and not required', async () => {
        const s = new StringSerializer({ required: false, defaultValue: 'default' });
        assert.equal(await s.validate(undefined, 'n'), 'default');
    });

    it('validates minLength', async () => {
        const s = new StringSerializer({ minLength: 3 });
        assert.equal(await s.validate('abc', 'n'), 'abc');
        await assertRejects(() => s.validate('ab', 'n'), ValueValidationError, '3');
    });

    it('validates maxLength', async () => {
        const s = new StringSerializer({ maxLength: 5 });
        assert.equal(await s.validate('hello', 'n'), 'hello');
        await assertRejects(() => s.validate('toolong', 'n'), ValueValidationError, '5');
    });

    it('validates pattern', async () => {
        const s = new StringSerializer({ pattern: /^\d{4}$/ });
        assert.equal(await s.validate('1234', 'code'), '1234');
        await assertRejects(() => s.validate('12x4', 'code'), ValueValidationError);
        await assertRejects(() => s.validate('123', 'code'), ValueValidationError);
    });

    it('runs custom validator', async () => {
        const s = new StringSerializer({ validator: v => v.startsWith('VN') });
        assert.equal(await s.validate('VN123', 'code'), 'VN123');
        await assertRejects(() => s.validate('US123', 'code'), ValueValidationError);
    });

    it('applies transform before coerce', async () => {
        const s = new StringSerializer({ transform: v => (v as string).trim().toLowerCase() });
        assert.equal(await s.validate('  Hello  ', 'n'), 'hello');
    });

    it('throws TransformError when transform throws', async () => {
        const s = new StringSerializer({ transform: () => { throw new Error('bad'); } });
        await assertRejects(() => s.validate('x', 'n'), TransformError);
    });

    it('uses verboseName in error messages', async () => {
        const s = new StringSerializer({ required: true, verboseName: 'Họ tên' });
        await assertRejects(() => s.validate(undefined, 'n'), MissingValueError, 'Họ tên');
    });

    it('many=true: validates array', async () => {
        const s = new StringSerializer({ many: true });
        assert.deepEqual(await s.validate(['a', 'b'], 'tags'), ['a', 'b']);
    });

    it('many=true: coerces each item', async () => {
        const s = new StringSerializer({ many: true });
        assert.deepEqual(await s.validate([1, 2], 'tags'), ['1', '2']);
    });

    it('many=true: throws when value is not an array', async () => {
        const s = new StringSerializer({ many: true });
        await assertRejects(() => s.validate('not-array', 'tags'), ValueValidationError);
    });

    it('many=true, required=false: returns [] for missing', async () => {
        const s = new StringSerializer({ many: true, required: false });
        assert.deepEqual(await s.validate(undefined, 'tags'), []);
    });

    it('many=true, required=true: throws for missing', async () => {
        const s = new StringSerializer({ many: true, required: true });
        await assertRejects(() => s.validate(undefined, 'tags'), MissingValueError);
    });

    it('run() standalone mode', async () => {
        const s = new StringSerializer({ required: true });
        assert.equal(await s.run('hello'), 'hello');
        await assertRejects(() => s.run(undefined), MissingValueError);
    });
});

// ─── NumberSerializer ─────────────────────────────────────────────────────────

describe('NumberSerializer', () => {
    it('passes a valid number', async () => {
        const s = new NumberSerializer();
        assert.equal(await s.validate(42, 'n'), 42);
    });

    it('coerces numeric string', async () => {
        const s = new NumberSerializer();
        assert.equal(await s.validate('99', 'n'), 99);
    });

    it('throws ValueValidationError for NaN', async () => {
        const s = new NumberSerializer();
        await assertRejects(() => s.validate('abc', 'n'), ValueValidationError);
        await assertRejects(() => s.validate(NaN, 'n'), ValueValidationError);
    });

    it('throws MissingValueError for required missing', async () => {
        const s = new NumberSerializer({ required: true });
        await assertRejects(() => s.validate(undefined, 'n'), MissingValueError);
    });

    it('validates min', async () => {
        const s = new NumberSerializer({ min: 0 });
        assert.equal(await s.validate(0, 'n'), 0);
        await assertRejects(() => s.validate(-1, 'n'), ValueValidationError, '0');
    });

    it('validates max', async () => {
        const s = new NumberSerializer({ max: 100 });
        assert.equal(await s.validate(100, 'n'), 100);
        await assertRejects(() => s.validate(101, 'n'), ValueValidationError, '100');
    });

    it('uses defaultValue when missing', async () => {
        const s = new NumberSerializer({ required: false, defaultValue: 0 });
        assert.equal(await s.validate(undefined, 'n'), 0);
    });

    it('many=true: validates array of numbers', async () => {
        const s = new NumberSerializer({ many: true, min: 0 });
        assert.deepEqual(await s.validate([1, 2, 3], 'grades'), [1, 2, 3]);
    });

    it('many=true: throws on invalid item', async () => {
        const s = new NumberSerializer({ many: true });
        await assertRejects(() => s.validate([1, 'abc'], 'grades'), ValueValidationError);
    });

    it('run() standalone mode', async () => {
        const s = new NumberSerializer({ min: 1 });
        assert.equal(await s.run(5), 5);
        await assertRejects(() => s.run(0), ValueValidationError);
    });
});

// ─── FloatSerializer ──────────────────────────────────────────────────────────

describe('FloatSerializer', () => {
    it('parses float string', async () => {
        const s = new FloatSerializer();
        assert.equal(await s.validate('3.14', 'n'), 3.14);
    });

    it('rounds to precision', async () => {
        const s = new FloatSerializer({ precision: 2 });
        assert.equal(await s.validate(3.14159, 'n'), 3.14);
        assert.equal(await s.validate('2.555', 'n'), 2.56);
    });

    it('validates min and max', async () => {
        const s = new FloatSerializer({ min: 0.0, max: 1.0 });
        assert.equal(await s.validate(0.5, 'n'), 0.5);
        await assertRejects(() => s.validate(-0.1, 'n'), ValueValidationError);
        await assertRejects(() => s.validate(1.1, 'n'), ValueValidationError);
    });

    it('throws for NaN', async () => {
        const s = new FloatSerializer();
        await assertRejects(() => s.validate('nope', 'n'), ValueValidationError);
    });

    it('run() standalone mode', async () => {
        const s = new FloatSerializer({ precision: 1 });
        assert.equal(await s.run(3.75), 3.8);
    });
});

// ─── BooleanSerializer ────────────────────────────────────────────────────────

describe('BooleanSerializer', () => {
    it('passes true and false', async () => {
        const s = new BooleanSerializer();
        assert.equal(await s.validate(true, 'n'), true);
        assert.equal(await s.validate(false, 'n'), false);
    });

    it('throws for non-boolean', async () => {
        const s = new BooleanSerializer();
        await assertRejects(() => s.validate(1, 'n'), ValueValidationError);
        await assertRejects(() => s.validate('true', 'n'), ValueValidationError);
    });

    it('returns undefined for missing non-required', async () => {
        const s = new BooleanSerializer({ required: false });
        assert.equal(await s.validate(undefined, 'n'), undefined);
    });

    it('throws MissingValueError when required', async () => {
        const s = new BooleanSerializer({ required: true });
        await assertRejects(() => s.validate(undefined, 'n'), MissingValueError);
    });

    it('uses defaultValue', async () => {
        const s = new BooleanSerializer({ required: false, defaultValue: false });
        assert.equal(await s.validate(undefined, 'n'), false);
    });

    it('run() standalone mode', async () => {
        const s = new BooleanSerializer({ required: true });
        assert.equal(await s.run(true), true);
        await assertRejects(() => s.run(undefined), MissingValueError);
    });
});

// ─── FieldSerializer — many × required matrix ─────────────────────────────────

describe('FieldSerializer — many × required matrix', () => {
    class S extends ObjectSerializer {
        a = new NumberSerializer({ many: true, required: true });  // number[]
        b = new NumberSerializer({ many: true, required: false }); // number[]?   ([] when absent)
        c = new NumberSerializer({ many: false, required: true }); // number
        d = new NumberSerializer({ many: false, required: false }); // number?
    }


    it('many+required: throws when absent', async () => {
        await assertRejects(() => new S().run({ c: 3 }), MissingValueError);
    });

    it('many+required: returns array when present', async () => {
        const r = await new S().run({ a: [1, 2], c: 3 });
        assert.deepEqual(r.a, [1, 2]);
    });

    it('many+optional: returns [] when absent', async () => {
        const r = await new S().run({ a: [1], c: 3 });
        assert.deepEqual(r.b, []);
    });

    it('many+optional: returns array when present', async () => {
        const r = await new S({}).run({ a: [1], b: [4, 5], c: 3 });
        assert.deepEqual(r.b, [4, 5]);
    });

    it('single+required: throws when absent', async () => {
        await assertRejects(() => new S().run({ a: [1] }), MissingValueError);
    });

    it('single+required: returns value when present', async () => {
        const r = await new S().run({ a: [1], c: 42 });
        assert.equal(r.c, 42);
    });

    it('single+optional: returns undefined when absent', async () => {
        const r = await new S().run({ a: [1], c: 3 });
        assert.equal(r.d, undefined);
    });

    it('single+optional: returns value when present', async () => {
        const r = await new S().run({ a: [1], c: 3, d: 99 });
        assert.equal(r.d, 99);
    });
});

// ─── ArrayFieldSerializer ─────────────────────────────────────────────────────

describe('ArrayFieldSerializer — primitives', () => {
    it('validates array of numbers', async () => {
        const s = new ArrayFieldSerializer({ items: new NumberSerializer() });
        assert.deepEqual(await s.validate([1, 2, 3], 'ids'), [1, 2, 3]);
    });

    it('validates array of strings', async () => {
        const s = new ArrayFieldSerializer({ items: new StringSerializer() });
        assert.deepEqual(await s.validate(['a', 'b'], 'tags'), ['a', 'b']);
    });

    it('validates items with per-item rules', async () => {
        const s = new ArrayFieldSerializer({ items: new NumberSerializer({ min: 0, max: 100 }) });
        await assertRejects(() => s.validate([50, 150], 'scores'), ValueValidationError, '100');
    });

    it('throws when value is not an array', async () => {
        const s = new ArrayFieldSerializer({ items: new StringSerializer() });
        await assertRejects(() => s.validate('not-array', 'tags'), ValueValidationError);
    });

    it('validates minItems', async () => {
        const s = new ArrayFieldSerializer({ items: new StringSerializer(), minItems: 2 });
        await assertRejects(() => s.validate(['a'], 'tags'), ValueValidationError, '2');
        assert.deepEqual(await s.validate(['a', 'b'], 'tags'), ['a', 'b']);
    });

    it('validates maxItems', async () => {
        const s = new ArrayFieldSerializer({ items: new StringSerializer(), maxItems: 3 });
        await assertRejects(() => s.validate(['a', 'b', 'c', 'd'], 'tags'), ValueValidationError, '3');
        assert.deepEqual(await s.validate(['a', 'b'], 'tags'), ['a', 'b']);
    });

    it('returns undefined for missing non-required', async () => {
        const s = new ArrayFieldSerializer({ items: new NumberSerializer(), required: false });
        assert.equal(await s.validate(undefined, 'ids'), undefined);
    });

    it('throws MissingValueError for required missing', async () => {
        const s = new ArrayFieldSerializer({ items: new NumberSerializer(), required: true });
        await assertRejects(() => s.validate(undefined, 'ids'), MissingValueError);
    });

    it('run() standalone mode', async () => {
        const s = new ArrayFieldSerializer({ items: new NumberSerializer({ min: 1 }), minItems: 1 });
        assert.deepEqual(await s.run([1, 2, 3]), [1, 2, 3]);
        await assertRejects(() => s.run([]), ValueValidationError, '1');
    });
});

describe('ArrayFieldSerializer — with ObjectSerializer items', () => {
    class AddressSerializer extends ObjectSerializer {
        city = new StringSerializer({ required: true });
        zip = new StringSerializer({ required: true, pattern: /^\d{5,6}$/ });
    }

    it('validates array of objects', async () => {
        const s = new ArrayFieldSerializer({ items: new AddressSerializer() });
        const result = await s.validate([
            { city: 'HCM', zip: '700000' },
            { city: 'HN', zip: '100000' },
        ], 'addresses');
        assert.deepEqual(result, [
            { city: 'HCM', zip: '700000' },
            { city: 'HN', zip: '100000' },
        ]);
    });

    it('throws on invalid item in array', async () => {
        const s = new ArrayFieldSerializer({ items: new AddressSerializer() });
        await assertRejects(
            () => s.validate([{ city: 'HCM', zip: 'bad' }], 'addresses'),
            ValueValidationError,
        );
    });

    it('throws on missing required field inside item', async () => {
        const s = new ArrayFieldSerializer({ items: new AddressSerializer() });
        await assertRejects(
            () => s.validate([{ zip: '700000' }], 'addresses'),
            MissingValueError,
        );
    });

    it('returns undefined for missing non-required', async () => {
        const s = new ArrayFieldSerializer({ items: new AddressSerializer(), required: false });
        assert.equal(await s.validate(undefined, 'addresses'), undefined);
    });

    it('run() standalone mode', async () => {
        const s = new ArrayFieldSerializer({ items: new AddressSerializer(), minItems: 1 });
        const result = await s.run([{ city: 'HCM', zip: '700000' }]);
        assert.deepEqual(result, [{ city: 'HCM', zip: '700000' }]);
    });
});

// ─── ObjectSerializer — flat object ───────────────────────────────────────────

describe('ObjectSerializer — flat object', () => {
    class UserSerializer extends ObjectSerializer {
        name = new StringSerializer({ required: true, minLength: 2 });
        age = new NumberSerializer({ required: true, min: 0, max: 150 });
        email = new StringSerializer({ required: false, pattern: /^[^\s@]+@[^\s@]+\.[^\s@]+$/ });
    }

    it('validates a valid object', async () => {
        const r = await new UserSerializer().run({ name: 'Ben', age: 25, email: 'ben@test.com' });
        assert.deepEqual(r, { name: 'Ben', age: 25, email: 'ben@test.com' });
    });

    it('throws on missing required field', async () => {
        await assertRejects(() => new UserSerializer().run({ age: 25 }), MissingValueError);
    });

    it('throws on minLength violation', async () => {
        await assertRejects(() => new UserSerializer().run({ name: 'B', age: 25 }), ValueValidationError);
    });

    it('optional field is undefined when missing', async () => {
        const r = await new UserSerializer().run({ name: 'Ben', age: 25 });
        assert.equal(r.email, undefined);
    });
});

// ─── ObjectSerializer — field remapping ───────────────────────────────────────

describe('ObjectSerializer — field remapping', () => {
    class StaffSerializer extends ObjectSerializer {
        fullName = new StringSerializer({ field: 'full_name', required: true });
        empCode = new NumberSerializer({ field: 'emp_code', required: true });
    }

    it('maps source keys to output keys', async () => {
        const r = await new StaffSerializer().run({ full_name: 'Nguyen Van A', emp_code: 123 });
        assert.deepEqual(r, { fullName: 'Nguyen Van A', empCode: 123 });
    });
});

// ─── ObjectSerializer — transform ────────────────────────────────────────────

describe('ObjectSerializer — transform on field', () => {
    class EventSerializer extends ObjectSerializer {
        title = new StringSerializer({ required: true });
        startTime = new NumberSerializer({
            field: 'start_time',
            required: true,
            transform: (v) => new Date(v as string).getTime(),
        });
    }

    it('applies field transform', async () => {
        const r = await new EventSerializer().run({ title: 'Test', start_time: '2024-01-01T00:00:00.000Z' });
        r!.startTime
        assert.equal(typeof r.startTime, 'number');
        assert.ok(r.startTime > 0);
    });
});

// ─── ObjectSerializer — ${key}Validate hooks ──────────────────────────────────

describe('ObjectSerializer — ${key}Validate hooks', () => {
    class RegistrationSerializer extends ObjectSerializer {
        username = new StringSerializer({ required: true });
        password = new StringSerializer({ required: true, minLength: 8 });
        confirm = new StringSerializer({ required: true });

        confirmValidate = async (value: string, output: Record<string, unknown>) => {
            return value === output['password'];
        };
    }

    it('passes when hook returns true', async () => {
        const r = await new RegistrationSerializer().run({
            username: 'ben',
            password: 'secret123',
            confirm: 'secret123',
        });
        assert.deepEqual(r, { username: 'ben', password: 'secret123', confirm: 'secret123' });
    });

    it('throws ValueValidationError when hook returns false', async () => {
        await assertRejects(
            () => new RegistrationSerializer().run({
                username: 'ben',
                password: 'secret123',
                confirm: 'wrong',
            }),
            ValueValidationError,
        );
    });
});

// ─── ObjectSerializer — nested ────────────────────────────────────────────────

describe('ObjectSerializer — nested object', () => {
    class AddressSerializer<R extends boolean = true, M extends boolean = false> extends ObjectSerializer<R, M> {
        city = new StringSerializer({ required: true });
        zip = new StringSerializer({ required: true, pattern: /^\d{5,6}$/ });
    }

    class PersonSerializer extends ObjectSerializer {
        name = new StringSerializer({ required: true });
        address = new AddressSerializer({ required: true });
    }

    it('validates nested serializer', async () => {
        const r = await new PersonSerializer().run({
            name: 'Ben',
            address: { city: 'HCM', zip: '700000' },
        });
        assert.deepEqual(r, { name: 'Ben', address: { city: 'HCM', zip: '700000' } });
    });

    it('throws on invalid nested field', async () => {
        await assertRejects(
            () => new PersonSerializer().run({ name: 'Ben', address: { city: 'HCM', zip: 'abc' } }),
            ValueValidationError,
        );
    });

    it('throws when required nested object is missing', async () => {
        await assertRejects(
            () => new PersonSerializer().run({ name: 'Ben' }),
            MissingValueError,
        );
    });

    it('optional nested serializer is undefined when omitted', async () => {
        class ArticleSerializer extends ObjectSerializer {
            title = new StringSerializer({ required: true });
            tag = new AddressSerializer({ required: false });
        }
        const r = await new ArticleSerializer().run({ title: 'Hello' });
        assert.equal(r.tag, undefined);
    });
});

// ─── ObjectSerializer — ArrayFieldSerializer field ────────────────────────────

describe('ObjectSerializer — ArrayFieldSerializer field', () => {
    class AddressSerializer extends ObjectSerializer {
        city = new StringSerializer({ required: true });
    }

    class UserSerializer extends ObjectSerializer {
        name = new StringSerializer({ required: true });
        tags = new ArrayFieldSerializer({ items: new StringSerializer(), required: false, minItems: 1 });
        addresses = new ArrayFieldSerializer({ items: new AddressSerializer(), required: true });
    }

    it('validates ArrayFieldSerializer fields', async () => {
        const r = await new UserSerializer().run({
            name: 'Ben',
            tags: ['ts', 'node'],
            addresses: [{ city: 'HCM' }],
        });
        assert.deepEqual(r, {
            name: 'Ben',
            tags: ['ts', 'node'],
            addresses: [{ city: 'HCM' }],
        });
    });

    it('throws when required ArrayFieldSerializer field is missing', async () => {
        await assertRejects(
            () => new UserSerializer().run({ name: 'Ben', tags: ['ts'], addresses: undefined }),
            MissingValueError,
        );
    });

    it('optional ArrayFieldSerializer field is undefined when absent', async () => {
        const r = await new UserSerializer().run({
            name: 'Ben',
            addresses: [{ city: 'HCM' }],
        });
        assert.equal(r.tags, undefined);
    });
});

// ─── ObjectSerializer — many (array of objects) ───────────────────────────────

describe('ObjectSerializer — many=true', () => {
    class ItemSerializer<R extends boolean = true, M extends boolean = false> extends ObjectSerializer<R, M> {
        id = new NumberSerializer({ required: true });
        qty = new NumberSerializer({ required: true, min: 1 });
    }

    it('run() validates an array of objects', async () => {
        const r = await new ItemSerializer<false, true>({ many: true }).run([
            { id: 1, qty: 2 },
            { id: 2, qty: 5 },
        ]);
        assert.deepEqual(r, [{ id: 1, qty: 2 }, { id: 2, qty: 5 }]);
    });

    it('throws on invalid item in strict mode', async () => {
        await assertRejects(
            () => new ItemSerializer<false, true>({ many: true }).run([{ id: 1, qty: 2 }, { id: 2 }]),
            MissingValueError,
        );
    });
});

// ─── ObjectSerializer — soft mode ─────────────────────────────────────────────

describe('ObjectSerializer — soft mode', () => {
    class ItemSerializer<R extends boolean = true, M extends boolean = false> extends ObjectSerializer<R, M> {
        id = new NumberSerializer({ required: true });
        qty = new NumberSerializer({ required: true, min: 1 });
    }

    it('soft mode collects per-field errors without throwing', async () => {
        const s = new ItemSerializer<false, true>({ many: true });
        s._data = [
            { id: 1, qty: 2 },
            { id: 'bad' },       // NaN → ValueValidationError, missing qty → MissingValueError
            { id: 3, qty: 0 },   // qty < 1 → ValueValidationError
            { id: 4, qty: 1 },
        ] as never;
        await s.validate(true);
        assert.equal((s.data as unknown[]).length, 2, 'only valid objects');
        assert.equal(s.errors.length, 2, 'one error per invalid item');
    });

    it('strict mode throws on first error', async () => {
        const s = new ItemSerializer<false, true>({ many: true });
        await assertRejects(
            () => s.run([{ id: 1, qty: 2 }, { id: 2 }] as never),
            MissingValueError,
        );
    });
});

// ─── ObjectSerializer — serialize / toJson ────────────────────────────────────

describe('ObjectSerializer — serialize and toJson', () => {
    class S extends ObjectSerializer {
        name = new StringSerializer({ required: true });
    }

    it('serialize() returns the validated data', async () => {
        const s = new S();
        await s.run({ name: 'Ben' });
        assert.deepEqual(s.serialize(), { name: 'Ben' });
    });

    it('toJson() returns JSON string', async () => {
        const s = new S();
        await s.run({ name: 'Ben' });
        assert.equal(s.toJson(), JSON.stringify({ name: 'Ben' }));
    });

    it('serialize() throws if run() has not been called', () => {
        const s = new S();
        assert.throws(() => s.serialize(), ValueValidationError);
    });
});

// ─── ObjectSerializer — primitive many fields ─────────────────────────────────

describe('ObjectSerializer — primitive many fields', () => {
    class CourseSerializer extends ObjectSerializer {
        name = new StringSerializer({ required: true });
        tags = new StringSerializer({ many: true, required: false });
    }

    it('validates primitive array field', async () => {
        const r = await new CourseSerializer().run({ name: 'DevOps', tags: ['cloud', 'k8s'] });
        assert.deepEqual(r, { name: 'DevOps', tags: ['cloud', 'k8s'] });
    });

    it('optional many field returns [] when absent', async () => {
        const r = await new CourseSerializer().run({ name: 'DevOps' });
        assert.deepEqual(r.tags, []);
    });
});

// ─── ObjectSerializer — nested many × required matrix ─────────────────────────

describe('ObjectSerializer — nested many × required matrix', () => {
    class ItemSerializer<R extends boolean = true, M extends boolean = false> extends ObjectSerializer<R, M> {
        id = new NumberSerializer({ required: true });
    }

    class S extends ObjectSerializer {
        a = new ItemSerializer({ many: true, required: true });  // T[]
        b = new ItemSerializer({ many: true, required: false }); // T[] | undefined
        c = new ItemSerializer({ many: false, required: true });         // T
        d = new ItemSerializer({ required: false });                           // T | undefined
    }

    it('many+required: throws when absent', async () => {
        await assertRejects(() => new S().run({ c: { id: 1 } }), MissingValueError);
    });

    it('many+required: returns array when present', async () => {
        const r = await new S().run({ a: [{ id: 1 }], c: { id: 2 } });
        assert.deepEqual(r.a, [{ id: 1 }]);
    });

    it('many+optional: returns undefined when absent', async () => {
        const r = await new S().run({ a: [{ id: 1 }], c: { id: 2 } });
        assert.equal(r.b, undefined);
    });

    it('many+optional: returns array when present', async () => {
        const r = await new S().run({ a: [{ id: 1 }], b: [{ id: 3 }], c: { id: 2 } });
        assert.deepEqual(r.b, [{ id: 3 }]);
    });

    it('single+required: throws when absent', async () => {
        await assertRejects(() => new S().run({ a: [{ id: 1 }] }), MissingValueError);
    });

    it('single+required: returns object when present', async () => {
        const r = await new S().run({ a: [{ id: 1 }], c: { id: 99 } });
        assert.deepEqual(r.c, { id: 99 });
    });

    it('single+optional: returns undefined when absent', async () => {
        const r = await new S().run({ a: [{ id: 1 }], c: { id: 2 } });
        assert.equal(r.d, undefined);
    });

    it('single+optional: returns object when present', async () => {
        const r = await new S().run({ a: [{ id: 1 }], c: { id: 2 }, d: { id: 5 } });
        assert.deepEqual(r.d, { id: 5 });
    });
});

// ─── ObjectSerializer — full nested example ───────────────────────────────────

describe('ObjectSerializer — full nested example', () => {
    class CourseSerializer<R extends boolean = true, M extends boolean = false> extends ObjectSerializer<R, M> {
        name = new StringSerializer({ required: true });
        tags = new StringSerializer({ many: true, required: false });
    }

    class StudentSerializer extends ObjectSerializer {
        name = new StringSerializer({ required: true });
        age = new NumberSerializer({ min: 0, max: 150 });
        grades = new NumberSerializer({ many: true, required: true, min: 0, max: 10 });
        courses = new CourseSerializer({ many: true, required: true });
        scores = new ArrayFieldSerializer({ required: true, items: new NumberSerializer({ min: 0, max: 100 }) });
    }



    const input = {
        name: 'Nguyen Van A',
        age: 20,
        grades: [8, 9, 10],
        courses: [{ name: 'DevOps', tags: ['cloud'] }],
        scores: [85, 90],
    };

    it('validates the full nested structure', async () => {
        const r = await new StudentSerializer().run(input);
        assert.deepEqual(r, input);
    });

    it('throws on invalid grade', async () => {
        await assertRejects(
            () => new StudentSerializer().run({ ...input, grades: [8, 11] }),
            ValueValidationError,
        );
    });

    it('throws on missing course name', async () => {
        await assertRejects(
            () => new StudentSerializer().run({ ...input, courses: [{ tags: ['cloud'] }] }),
            MissingValueError,
        );
    });

    it('throws on scores item out of range', async () => {
        await assertRejects(
            () => new StudentSerializer().run({ ...input, scores: [50, 200] }),
            ValueValidationError,
            '100',
        );
    });
});

// ─── FieldSerializer — type-annotated required×many matrix ────────────────────

describe('FieldSerializer — type-annotated required×many matrix', () => {
    class S extends ObjectSerializer {
        a = new NumberSerializer({ required: true, many: true }); // number[]
        b = new NumberSerializer({ required: false, many: true as const }); // number[] (optional)
        c = new NumberSerializer({ required: true, many: false as const }); // number
        d = new NumberSerializer({ required: false, many: false as const }); // number (optional)
    }

    it('all fields present — type matches', async () => {
        const result =
            await new S().run({ a: [1, 2], b: [3], c: 42, d: 9 });

        assert.deepEqual(result.a, [1, 2]);
        assert.deepEqual(result.b, [3]);
        assert.equal(result.c, 42);
        assert.equal(result.d, 9);
    });

    it('optional fields absent — type allows undefined', async () => {
        const result: { a: number[]; b?: number[]; c: number; d?: number } =
            await new S().run({ a: [1], c: 10 });
        assert.deepEqual(result.b, []);   // many+optional absent → []
        assert.equal(result.d, undefined); // single+optional absent → undefined
    });

    it('required field absent — throws MissingValueError', async () => {
        await assertRejects(() => new S().run({ c: 1 } as never), MissingValueError);
    });

    it('required single field absent — throws MissingValueError', async () => {
        await assertRejects(() => new S().run({ a: [1] } as never), MissingValueError);
    });
});

// ─── ObjectSerializer — type-annotated nested matrix ──────────────────────────

describe('ObjectSerializer — type-annotated nested matrix', () => {
    class S<R extends boolean = true, M extends boolean = false> extends ObjectSerializer<R, M> {
        a = new NumberSerializer({ required: true, many: true as const });
        b = new NumberSerializer({ required: false, many: true as const });
        c = new NumberSerializer({ required: true, many: false as const });
        d = new NumberSerializer({ required: false, many: false as const });
    }

    class D extends ObjectSerializer {
        a = new S<true, true>({ required: true, many: true }); // S[] required
        b = new S<true, false>({ required: true, many: false }); // S  required
        c = new S<false, true>({ required: false, many: true }); // S[] optional
        d = new S<false, false>({ required: false, many: false }); // S  optional
    }

    it('all fields present — type matches', async () => {
        const sData = { a: [1], c: 2 };
        const result: InferOutput<D> =
            await new D().run({ a: [sData], b: sData });
        assert.deepEqual(result.a, [{ a: [1], b: [], c: 2, d: undefined }]);
        assert.deepEqual(result.b, { a: [1], b: [], c: 2, d: undefined });
        assert.equal(result.c, undefined);
        assert.equal(result.d, undefined);
    });

    it('optional nested fields absent — type allows undefined', async () => {
        const sData = { a: [1], c: 2 };
        const result: InferOutput<D> =
            await new D().run({ a: [sData], b: sData });
        assert.equal(result.c, undefined);
        assert.equal(result.d, undefined);
    });

    it('required nested field absent — throws MissingValueError', async () => {
        await assertRejects(
            () => new D().run({ b: { a: [1], c: 2 } } as never),
            MissingValueError,
        );
    });

    it('required single nested field absent — throws MissingValueError', async () => {
        await assertRejects(
            () => new D().run({ a: [{ a: [1], c: 2 }] } as never),
            MissingValueError,
        );
    });
});
