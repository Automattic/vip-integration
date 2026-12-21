/**
 * Finds the global constants a PHP file defines, by walking the file with a
 * small lexer instead of matching a regex against its text. The lexer knows
 * where code stops and something else starts (inline HTML, comments, strings,
 * heredocs), so `define( 'NAME', ... )` written inside a string or a comment is
 * not counted, and an apostrophe in a heredoc cannot hide the code after it.
 *
 * It is not a PHP parser: it does not evaluate anything, follow `require`, or
 * know whether a line of code is reached at runtime.
 */

type Token =
	/** A string whose value is known without running the code; `value` is null otherwise. */
	| { type: 'string'; value: string | null }
	/** A name, possibly qualified: `define`, `\define`, `Acme\Widget`. */
	| { type: 'name'; value: string }
	| { type: 'variable' }
	/** Anything else: one character, or one of `->`, `?->`, `::`. */
	| { type: 'punct'; value: string };

const NAME = /[A-Za-z_\\\u0080-\uffff][A-Za-z0-9_\\\u0080-\uffff]*/y;
const NAME_CHAR = /[A-Za-z0-9_\u0080-\uffff]/;
const VARIABLE = /\$[A-Za-z_\u0080-\uffff][A-Za-z0-9_\u0080-\uffff]*/y;
const LINE_INDENT = /[ \t]*/y;
const OPEN_TAG = /<\?(?:php(?=\s|$)|=)/gi;
const HEREDOC_START = /<<<[ \t]*(?:"([A-Za-z_]\w*)"|'([A-Za-z_]\w*)'|([A-Za-z_]\w*))\r?\n/y;

/** Index just past the end of a `//` or `#` comment starting at `start`. */
function endOfLineComment( source: string, start: number ): number {
	for ( let index = start; index < source.length; index++ ) {
		const char = source[ index ];
		// A closing tag ends the comment too, and is left for the caller to read.
		if ( char === '\n' || char === '\r' || source.startsWith( '?>', index ) ) {
			return index;
		}
	}
	return source.length;
}

/**
 * Read a quoted string starting at the opening quote. Returns the index just
 * past the closing quote and the string's value, or a null value when the string
 * has an escape sequence or interpolates a variable.
 */
function readQuoted( source: string, start: number ): { end: number; value: string | null } {
	const quote = source[ start ];
	let literal = true;
	let index = start + 1;

	while ( index < source.length ) {
		const char = source[ index ];
		if ( char === quote ) {
			return { end: index + 1, value: literal ? source.slice( start + 1, index ) : null };
		}
		if ( char === '\\' ) {
			literal = false;
			index += 2;
		} else if ( quote !== "'" && char === '{' && source[ index + 1 ] === '$' ) {
			// `{$user["name"]}`: the quotes inside the braces do not end the string.
			literal = false;
			index = endOfInterpolation( source, index );
		} else {
			if ( quote !== "'" && char === '$' ) {
				literal = false;
			}
			index++;
		}
	}
	return { end: source.length, value: null };
}

/** Index just past the `}` that closes a `{$...}` interpolation starting at `start`. */
function endOfInterpolation( source: string, start: number ): number {
	let depth = 0;
	let index = start;

	while ( index < source.length ) {
		const char = source[ index ];
		if ( char === "'" || char === '"' ) {
			index = readQuoted( source, index ).end;
			continue;
		}
		if ( char === '{' ) {
			depth++;
		} else if ( char === '}' && --depth === 0 ) {
			return index + 1;
		}
		index++;
	}
	return source.length;
}

/**
 * Index just past the closing label of a heredoc or nowdoc whose body starts at
 * `bodyStart`. The body ends at the first line that starts with the label
 * (indented or not) and does not carry on as a longer name.
 */
function endOfHeredoc( source: string, bodyStart: number, label: string ): number {
	let lineStart = bodyStart;

	while ( lineStart < source.length ) {
		LINE_INDENT.lastIndex = lineStart;
		LINE_INDENT.exec( source );
		const labelEnd = LINE_INDENT.lastIndex + label.length;
		if (
			source.startsWith( label, LINE_INDENT.lastIndex ) &&
			! NAME_CHAR.test( source[ labelEnd ] ?? '' )
		) {
			return labelEnd;
		}
		const newline = source.indexOf( '\n', lineStart );
		if ( newline === -1 ) {
			break;
		}
		lineStart = newline + 1;
	}
	return source.length;
}

/**
 * Index just past the whitespace or comment at `index`, or `index` itself when
 * neither starts there.
 */
function skipTrivia( source: string, index: number ): number {
	const char = source[ index ];
	const next = source[ index + 1 ];

	if ( /\s/.test( char ) ) {
		return index + 1;
	}
	// `#[` opens an attribute, not a comment.
	if ( ( char === '/' && next === '/' ) || ( char === '#' && next !== '[' ) ) {
		return endOfLineComment( source, index );
	}
	if ( char === '/' && next === '*' ) {
		const close = source.indexOf( '*/', index + 2 );
		return close === -1 ? source.length : close + 2;
	}
	return index;
}

/**
 * Read the string, backtick command or heredoc that starts at `index`. Returns
 * null when none starts there.
 */
function readString( source: string, index: number ): { end: number; value: string | null } | null {
	const char = source[ index ];

	if ( char === "'" || char === '"' ) {
		return readQuoted( source, index );
	}
	if ( char === '`' ) {
		return { end: readQuoted( source, index ).end, value: null };
	}
	HEREDOC_START.lastIndex = index;
	const heredoc = HEREDOC_START.exec( source );
	if ( heredoc ) {
		const label = heredoc[ 1 ] ?? heredoc[ 2 ] ?? heredoc[ 3 ];
		return { end: endOfHeredoc( source, HEREDOC_START.lastIndex, label ), value: null };
	}
	return null;
}

/** Read the variable, name or punctuation that starts at `index`. */
function readWord( source: string, index: number ): { end: number; token: Token } {
	for ( const [ pattern, type ] of [
		[ VARIABLE, 'variable' ],
		[ NAME, 'name' ],
	] as const ) {
		pattern.lastIndex = index;
		if ( pattern.exec( source ) ) {
			const value = source.slice( index, pattern.lastIndex );
			return { end: pattern.lastIndex, token: type === 'name' ? { type, value } : { type } };
		}
	}
	const value =
		[ '?->', '->', '::' ].find( operator => source.startsWith( operator, index ) ) ??
		source[ index ];
	return { end: index + value.length, token: { type: 'punct', value } };
}

function tokenize( source: string ): Token[] {
	const tokens: Token[] = [];
	let index = 0;

	while ( index < source.length ) {
		// Outside PHP tags everything is inline HTML, up to the next opening tag.
		OPEN_TAG.lastIndex = index;
		if ( ! OPEN_TAG.exec( source ) ) {
			break;
		}
		index = OPEN_TAG.lastIndex;

		while ( index < source.length && ! source.startsWith( '?>', index ) ) {
			const afterTrivia = skipTrivia( source, index );
			const string = afterTrivia === index ? readString( source, index ) : null;
			if ( afterTrivia !== index ) {
				index = afterTrivia;
			} else if ( string ) {
				tokens.push( { type: 'string', value: string.value } );
				index = string.end;
			} else {
				const word = readWord( source, index );
				tokens.push( word.token );
				index = word.end;
			}
		}
		index += 2;
	}

	return tokens;
}

function isPunct( token: Token | undefined, value: string ): boolean {
	return token?.type === 'punct' && token.value === value;
}

function isName( token: Token | undefined, value: string ): boolean {
	return token?.type === 'name' && token.value.toLowerCase() === value;
}

/**
 * Split the tokens of a parenthesised or `;`-terminated list on its top-level
 * commas. `start` is the first token of the list; it ends at the first of
 * `closers` that is not nested in brackets. Returns the items and the index of
 * the token that ended the list.
 */
function splitList(
	tokens: Token[],
	start: number,
	closers: string[]
): { items: Token[][]; end: number } {
	const items: Token[][] = [ [] ];
	let depth = 0;
	let index = start;

	for ( ; index < tokens.length; index++ ) {
		const token = tokens[ index ];
		if ( token.type === 'punct' ) {
			if ( depth === 0 && closers.includes( token.value ) ) {
				break;
			}
			if ( depth === 0 && token.value === ',' ) {
				items.push( [] );
				continue;
			}
			if ( '([{'.includes( token.value ) ) {
				depth++;
			} else if ( ')]}'.includes( token.value ) ) {
				depth--;
			}
		}
		items[ items.length - 1 ].push( token );
	}
	return { items, end: index };
}

/** The value of `'a'` or `'a' . 'b' . 'c'`, or null for any other expression. */
function literalString( tokens: Token[] ): string | null {
	if ( tokens.length % 2 === 0 ) {
		return null;
	}
	let value = '';
	for ( const [ position, token ] of tokens.entries() ) {
		if ( position % 2 === 1 ) {
			if ( ! isPunct( token, '.' ) ) {
				return null;
			}
		} else if ( token.type !== 'string' || token.value === null ) {
			return null;
		} else {
			value += token.value;
		}
	}
	return value;
}

/** The constant name a `define( ... )` call passes, when it is written as a literal. */
function definedName( args: Token[][] ): string | null {
	const named = ( arg: Token[] ) => arg[ 0 ]?.type === 'name' && isPunct( arg[ 1 ], ':' );
	const byName = args.find( arg => named( arg ) && isName( arg[ 0 ], 'constant_name' ) );
	if ( byName ) {
		return literalString( byName.slice( 2 ) );
	}
	return args.length > 0 && ! named( args[ 0 ] ) ? literalString( args[ 0 ] ) : null;
}

/** True when the token at `index` is a call to PHP's own `define()`. */
function isDefineCall( tokens: Token[], index: number ): boolean {
	const token = tokens[ index ];
	const previous = tokens[ index - 1 ];
	return (
		( isName( token, 'define' ) || isName( token, '\\define' ) ) &&
		isPunct( tokens[ index + 1 ], '(' ) &&
		// Not `$object->define(`, `Thing::define(` or `function define(`.
		! [ '->', '?->', '::' ].some( operator => isPunct( previous, operator ) ) &&
		! isName( previous, 'function' )
	);
}

/**
 * Read a namespace declaration whose `namespace` keyword is at `index`:
 * `namespace Name;`, `namespace Name { ... }` or `namespace { ... }`. Returns
 * whether the code after it is in the global namespace and at which brace depth
 * its `const` statements sit, or null when the keyword does not open one.
 */
function readNamespace(
	tokens: Token[],
	index: number
): { global: boolean; constDepth: number } | null {
	const named = tokens[ index + 1 ]?.type === 'name';
	const after = tokens[ index + ( named ? 2 : 1 ) ];
	if ( isPunct( after, '{' ) ) {
		return { global: ! named, constDepth: 1 };
	}
	return named && isPunct( after, ';' ) ? { global: false, constDepth: 0 } : null;
}

/** The names a `const A = 1, B = 2;` statement declares; `start` is the token after `const`. */
function constNames( tokens: Token[], start: number ): { names: string[]; end: number } {
	const { items, end } = splitList( tokens, start, [ ';' ] );
	const names = items.flatMap( item =>
		item[ 0 ]?.type === 'name' && isPunct( item[ 1 ], '=' ) ? [ item[ 0 ].value ] : []
	);
	return { names, end };
}

/**
 * The names of the global constants `source` defines: every `define()` call
 * whose name is a string literal (or literals joined with `.`), and every `const`
 * statement outside a class and outside a named namespace.
 *
 * `define()` always creates a global constant, so those count in a namespaced
 * file too. A call counts wherever it is in the file, including inside an `if`
 * or a function body.
 */
export function phpGlobalConstants( source: string ): string[] {
	const tokens = tokenize( source );
	const names = new Set< string >();
	let braceDepth = 0;
	// A `const` statement defines a global constant when it is at `constDepth`
	// braces deep and the code is in the global namespace.
	let namespace = { global: true, constDepth: 0 };

	for ( let index = 0; index < tokens.length; index++ ) {
		const token = tokens[ index ];

		if ( isPunct( token, '{' ) ) {
			braceDepth++;
		} else if ( isPunct( token, '}' ) ) {
			braceDepth--;
		} else if ( isName( token, 'namespace' ) && braceDepth === 0 ) {
			namespace = readNamespace( tokens, index ) ?? namespace;
		} else if (
			isName( token, 'const' ) &&
			namespace.global &&
			braceDepth === namespace.constDepth
		) {
			const declared = constNames( tokens, index + 1 );
			declared.names.forEach( name => names.add( name ) );
			index = declared.end;
		} else if ( isDefineCall( tokens, index ) ) {
			const name = definedName( splitList( tokens, index + 2, [ ')' ] ).items );
			if ( name ) {
				names.add( name );
			}
		}
	}

	return [ ...names ];
}
