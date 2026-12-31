import { expect, test } from 'vitest';
import { employeeCreateBody, employeeUpdateBody } from '../src/index.ts';

const person = {
  name: 'Asha Patil', employeeCode: 'M-101', designation: 'Manager', department: 'Finance',
  email: 'asha@example.com', username: 'asha', password: 'asha-pass-1',
};
const newJoinee = { foodPaise: 60000, teaPaise: 20000 };
const wrongFields = (body: object) => employeeCreateBody.safeParse({ ...person, ...body }).error?.issues.map((issue) => issue.path.join('.'));

test('the new joinee amounts are optional, and used only when adding', () => {
  expect(employeeCreateBody.parse(person).newJoinee).toBe(undefined);
  expect(employeeCreateBody.parse({ ...person, newJoinee }).newJoinee).toEqual(newJoinee);
  expect(employeeUpdateBody.parse({ ...person, newJoinee })).not.toHaveProperty('newJoinee');
});

test('a Sodexo new joinee gets no Food money', () => {
  expect(wrongFields({ isSodexo: true, newJoinee })).toEqual(['newJoinee.foodPaise']);
  expect(wrongFields({ isSodexo: true, newJoinee: { foodPaise: 0, teaPaise: 20000 } })).toBe(undefined);
});

test('both amounts are needed, from ₹0 to ₹10,000', () => {
  for (const foodPaise of [undefined, -1, 0.5, 10_000_01]) {
    expect(wrongFields({ newJoinee: { foodPaise, teaPaise: 20000 } }), String(foodPaise)).toEqual(['newJoinee.foodPaise']);
  }
});
