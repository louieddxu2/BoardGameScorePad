import { expect, it } from 'vitest';
import { countHumans, getHumans, seatDisplayName, nextOpponentNumber, type HumanCount } from './playerSeats';

const person: { name: string; isVirtual?: boolean } = { name: 'Alice' };
const bot = (name: string) => ({ name, isVirtual: true });

it('separates people from scoring seats', () => {
    const seats = [person, bot('🤖 1'), bot('🤖 2')];
    expect(getHumans(seats)).toEqual([person]);
    expect(countHumans(seats)).toBe(1);
    // @ts-expect-error A seat count must not compile where a number of people is expected.
    const mistaken: HumanCount = seats.length;
    expect(mistaken).toBe(3);
});

it('numbers a new opponent with the lowest free number', () => {
    expect(nextOpponentNumber([person])).toBe(1);
    expect(nextOpponentNumber([person, bot('🤖 2')])).toBe(1);
    expect(nextOpponentNumber([bot('🤖 1'), bot('Automa'), bot('🤖 2')])).toBe(3);
});

it('shows the virtual marker once without changing names or labeling a human', () => {
    const seat = bot('Automa');
    expect(seatDisplayName(seat)).toBe('🤖 Automa');
    expect(seat.name).toBe('Automa');
    expect(seatDisplayName(bot('🤖 1'))).toBe('🤖 1');
    expect(seatDisplayName(bot('🤖 🤖 Automa'))).toBe('🤖 Automa');
    expect(seatDisplayName(bot(''))).toBe('🤖');
    expect(seatDisplayName(person)).toBe('Alice');
    expect(nextOpponentNumber([bot('1')])).toBe(2);
});
