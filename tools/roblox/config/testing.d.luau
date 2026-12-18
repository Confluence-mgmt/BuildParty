-- luau-lsp definitions for the Lune spec runner's globals (tools/roblox/test.luau).
type Matchers = {
	toBe: (any) -> (),
	toEqual: (any) -> (),
	toBeTruthy: () -> (),
	toBeFalsy: () -> (),
	toBeNil: () -> (),
	toBeCloseTo: (number, number?) -> (),
	toThrow: (string?) -> (),
}
type Expectation = Matchers & { never: Matchers }
type Place = {
	game: any,
	localPlayer: any,
	services: { [string]: any },
	run: (string) -> (),
	require: (string) -> any,
	instance: (string) -> any,
}
declare function describe(name: string, fn: () -> ()): ()
declare function it(name: string, fn: () -> ()): ()
declare function expect(value: any): Expectation
declare rbx: {
	place: () -> Place,
	require: (string) -> any,
}
