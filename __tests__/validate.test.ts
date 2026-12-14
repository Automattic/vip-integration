import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

import { formatHumanReport } from '../src/lib/validate/report';
import { looksLikeIntegration, validateIntegration } from '../src/lib/validate/validate';

import type { CheckStatus } from '../src/lib/validate/validate';

/** A complete handoff manifest matching the conformant fixture's names. */
function conformantManifest(): string {
	return [
		'manifest_version: 2',
		'manifest_kind: vip-integration-handoff',
		'integration:',
		'  slug: acme-widget',
		'  display_name: Acme Widget',
		'  summary: Example integration used in tests.',
		'  partner:',
		'    name: Acme',
		'    support_contact: support@acme.example',
		'documentation:',
		'  public_url: https://acme.example/docs/widget',
		'  support_url: https://acme.example/docs/widget/support',
		'runtime:',
		'  wordpress_plugin:',
		'    folder: acme-widget',
		'    entry_file: acme-widget.php',
		"    php_namespace: 'Acme\\Widget'",
		'    scope: site',
		'runtime_config:',
		'  fields:',
		'    - key: api_base_url',
		'      label: API base URL',
		'      type: url',
		'      required: true',
		'    - key: sync_mode',
		'      label: Sync mode',
		'      type: enum',
		'      required: true',
		'      values:',
		'        - export',
		'        - import',
		'      value_labels:',
		'        export: Export to the partner',
		'        import: Import from the partner',
		'telemetry:',
		'  prefix: acmewidget_',
		'  default_properties:',
		'    - plugin_version',
		'  events:',
		'    - name: acmewidget_sync_started',
		'      type: tracks',
		'      trigger: A sync starts.',
		'      properties:',
		'        - trigger',
		'release:',
		'  plugin_version: 1.0.0',
		'  version_strategy: latest',
		'  migration_required: false',
		'  changelog: Initial release.',
	].join( '\n' );
}

/** Write a minimal but fully conformant integration into `root`. */
function scaffoldConformant( root: string ): void {
	mkdirSync( join( root, 'docs' ), { recursive: true } );
	mkdirSync( join( root, 'inc' ), { recursive: true } );
	mkdirSync( join( root, '.github', 'workflows' ), { recursive: true } );

	writeFileSync(
		join( root, 'composer.json' ),
		JSON.stringify( {
			name: 'acme/widget',
			type: 'wordpress-plugin',
			autoload: { classmap: [ 'inc/' ] },
			scripts: {
				test: [ '@test:unit', '@test:e2e' ],
				'test:unit': 'phpunit',
				'test:e2e': 'npm test',
				'validate-integration': '@php bin/validate-integration.php',
			},
		} )
	);

	writeFileSync(
		join( root, 'package.json' ),
		JSON.stringify( { name: 'e2e', scripts: { test: 'playwright test', build: 'echo none' } } )
	);

	writeFileSync(
		join( root, 'acme-widget.php' ),
		`<?php\n/**\n * Plugin Name: Acme Widget\n */\nif ( defined( 'VIP_ACME_WIDGET_LOADED' ) ) {\n\treturn;\n}\ndefine( 'VIP_ACME_WIDGET_LOADED', true );\nrequire_once __DIR__ . '/vendor/autoload.php';\n`
	);

	writeFileSync( join( root, 'vip-manifest.yaml' ), conformantManifest() );

	writeFileSync(
		join( root, 'inc', 'class-config.php' ),
		`<?php\nfinal class Config {\n\tpublic const CONSTANT_NAME = 'VIP_ACME_WIDGET_CONFIG';\n\tpublic function __construct( $raw ) { if ( is_array( $raw ) ) {} }\n\tpublic function is_ready(): bool { return true; }\n\tpublic function missing_fields(): array { return []; }\n\tpublic function is_available(): bool { return defined( self::CONSTANT_NAME ); }\n}\n`
	);

	writeFileSync(
		join( root, 'inc', 'class-telemetry.php' ),
		`<?php\nfinal class Telemetry {\n\tprivate function __construct() {\n\t\tif ( class_exists( \\Automattic\\VIP\\Telemetry\\Telemetry::class ) ) {}\n\t}\n\tpublic function record_event( string $name, array $props = [] ): void {}\n}\n`
	);

	writeFileSync(
		join( root, 'docs', 'integration.md' ),
		[
			'# Integration',
			'',
			'## Build and test',
			'Run `composer install` and `npm ci`, then `composer test`. `npm run build` ships no assets.',
			'',
			'## Runtime config',
			'Config constant: `VIP_ACME_WIDGET_CONFIG`.',
			'',
			'Valid config:',
			'```php',
			"define( 'VIP_ACME_WIDGET_CONFIG', [ 'api_base_url' => 'x', 'api_token' => 'y' ] );",
			'```',
			'',
			'Incomplete config (a required value is missing):',
			'```php',
			"define( 'VIP_ACME_WIDGET_CONFIG', [ 'api_base_url' => 'x' ] );",
			'```',
		].join( '\n' )
	);

	writeFileSync(
		join( root, '.github', 'workflows', 'unit-tests.yml' ),
		[
			'jobs:',
			'  test:',
			'    strategy:',
			'      matrix:',
			'        config:',
			"          - { wp: 6.9.x, php: '8.2' }",
			"          - { wp: latest, php: '8.3' }",
			"          - { wp: latest, php: '8.4' }",
			"          - { wp: 7.0, php: '8.5' }",
		].join( '\n' )
	);
}

function statusById( root: string ): Record< string, CheckStatus > {
	const report = validateIntegration( root );
	return Object.fromEntries( report.results.map( result => [ result.id, result.status ] ) );
}

describe( 'validateIntegration', () => {
	let dir: string;

	beforeAll( () => {
		dir = mkdtempSync( join( tmpdir(), 'a8c-validate-' ) );
	} );

	afterAll( () => {
		rmSync( dir, { recursive: true, force: true } );
	} );

	it( 'passes every rule for a conformant integration', () => {
		const root = join( dir, 'conformant' );
		mkdirSync( root, { recursive: true } );
		scaffoldConformant( root );

		const report = validateIntegration( root );

		expect( report.conformant ).toBe( true );
		expect( report.results.every( result => result.status !== 'fail' ) ).toBe( true );
		expect( report.humanReview ).toHaveLength( 2 );
		expect( report.configChecksSkipped ).toBe( false );
	} );

	it( 'fails and reports which rules broke for a non-conformant integration', () => {
		const root = join( dir, 'broken' );
		mkdirSync( root, { recursive: true } );
		writeFileSync(
			join( root, 'composer.json' ),
			JSON.stringify( { name: 'acme/broken', type: 'library' } )
		);

		const report = validateIntegration( root );
		const status = statusById( root );

		expect( report.conformant ).toBe( false );
		expect( report.configChecksSkipped ).toBe( true );
		expect( status[ 'loads-through-starter-kit' ] ).toBe( 'fail' );
		expect( status[ 'composer-test' ] ).toBe( 'fail' );
		expect( status[ 'handoff-manifest' ] ).toBe( 'fail' );
		expect( status[ 'compatibility-matrix' ] ).toBe( 'fail' );
		// No config constant and no telemetry -> not applicable, not a failure.
		expect( status[ 'config-constant-documented' ] ).toBe( 'not_applicable' );
		expect( status[ 'telemetry-tracks-only' ] ).toBe( 'not_applicable' );
	} );

	it( 'fails rule 2 when composer test omits the e2e suite', () => {
		const root = join( dir, 'unit-only' );
		mkdirSync( root, { recursive: true } );
		scaffoldConformant( root );
		writeFileSync(
			join( root, 'composer.json' ),
			JSON.stringify( {
				type: 'wordpress-plugin',
				autoload: { classmap: [ 'inc/' ] },
				scripts: { test: 'phpunit', 'validate-integration': 'echo ok' },
			} )
		);

		expect( statusById( root )[ 'composer-test' ] ).toBe( 'fail' );
	} );

	it( 'fails rule 1 when the composer type is not wordpress-plugin', () => {
		const root = join( dir, 'wrong-type' );
		mkdirSync( root, { recursive: true } );
		scaffoldConformant( root );
		writeFileSync(
			join( root, 'composer.json' ),
			JSON.stringify( {
				type: 'library',
				autoload: { classmap: [ 'inc/' ] },
				scripts: { test: [ 'phpunit', 'playwright test' ], 'validate-integration': 'x' },
			} )
		);

		expect( statusById( root )[ 'loads-through-starter-kit' ] ).toBe( 'fail' );
	} );

	it( 'fails rule 1 when the plugin does not define the slug-derived loaded constant', () => {
		const root = join( dir, 'no-loaded-constant' );
		mkdirSync( root, { recursive: true } );
		scaffoldConformant( root );
		writeFileSync(
			join( root, 'acme-widget.php' ),
			`<?php\n/**\n * Plugin Name: Acme Widget\n */\n// define( 'VIP_ACME_WIDGET_LOADED', true );\nrequire_once __DIR__ . '/vendor/autoload.php';\n`
		);

		const result = validateIntegration( root ).results.find(
			check => check.id === 'loads-through-starter-kit'
		);

		expect( result?.status ).toBe( 'fail' );
		expect( result?.message ).toContain( 'does not define VIP_ACME_WIDGET_LOADED' );
	} );

	it( 'fails rule 1 when the loaded constant is not the slug-derived one', () => {
		const root = join( dir, 'other-loaded-constant' );
		mkdirSync( root, { recursive: true } );
		scaffoldConformant( root );
		writeFileSync(
			join( root, 'acme-widget.php' ),
			`<?php\n/**\n * Plugin Name: Acme Widget\n */\ndefine( "VIP_ACME_LOADED", true );\nrequire_once __DIR__ . '/vendor/autoload.php';\n`
		);

		const result = validateIntegration( root ).results.find(
			check => check.id === 'loads-through-starter-kit'
		);

		expect( result?.status ).toBe( 'fail' );
		expect( result?.message ).toContain( 'defines VIP_ACME_LOADED' );
		expect( result?.message ).toContain( 'checks VIP_ACME_WIDGET_LOADED' );
	} );

	it( 'does not check the loaded constant when there is no manifest slug', () => {
		const root = join( dir, 'loaded-constant-no-manifest' );
		mkdirSync( root, { recursive: true } );
		scaffoldConformant( root );
		rmSync( join( root, 'vip-manifest.yaml' ) );
		writeFileSync(
			join( root, 'acme-widget.php' ),
			`<?php\n/**\n * Plugin Name: Acme Widget\n */\nrequire_once __DIR__ . '/vendor/autoload.php';\n`
		);

		expect( statusById( root )[ 'loads-through-starter-kit' ] ).toBe( 'pass' );
	} );

	describe( 'rule 1: the loaded constant in the entry file', () => {
		const HEADER = '<?php\n/**\n * Plugin Name: Acme Widget\n */\n';
		const NAME = 'VIP_ACME_WIDGET_LOADED';
		let count = 0;

		/** Scaffold a conformant plugin, then replace its entry file and add `extra` files. */
		function rule1( entry: string, extra: Record< string, string > = {} ) {
			const root = join( dir, `loaded-${ count++ }` );
			mkdirSync( root, { recursive: true } );
			scaffoldConformant( root );
			writeFileSync( join( root, 'acme-widget.php' ), entry );
			for ( const [ file, contents ] of Object.entries( extra ) ) {
				mkdirSync( join( root, file, '..' ), { recursive: true } );
				writeFileSync( join( root, file ), contents );
			}
			return validateIntegration( root ).results.find(
				check => check.id === 'loads-through-starter-kit'
			);
		}

		const HEREDOC_THEN_GLOB = [
			'$notice = <<<HTML',
			"<p>Can't find the config.</p>",
			'HTML;',
			"$files = glob( __DIR__ . '/inc/*.php' );",
			'',
		].join( '\n' );

		it.each( [
			[ 'a plain define()', `define( '${ NAME }', true );\n` ],
			[ 'a double-quoted name', `define( "${ NAME }", true );\n` ],
			[ 'a file-level const', `const ${ NAME } = true;\n` ],
			[
				'a file-level const listed after another one',
				`const ACME_VERSION = '1.0', ${ NAME } = true;\n`,
			],
			[
				'a define() inside an if ( ! defined() ) block',
				`if ( ! defined( '${ NAME }' ) ) {\n\tdefine( '${ NAME }', true );\n}\n`,
			],
			[
				'a define() in a namespaced entry file',
				`namespace Acme\\Widget;\n\ndefine( '${ NAME }', true );\n`,
			],
			[
				'a fully qualified \\define()',
				`namespace Acme\\Widget;\n\n\\define( '${ NAME }', true );\n`,
			],
			[ 'a const in the global namespace block', `namespace {\n\tconst ${ NAME } = true;\n}\n` ],
			[
				'a define() after a heredoc with an apostrophe and a string with /* in it',
				`${ HEREDOC_THEN_GLOB }define( '${ NAME }', true );\n`,
			],
			[
				'a define() after a nowdoc with lines that start like its label',
				`$help = <<<'TXT'\n  TXTS is "plain text\n  TXT_END;\n  TXT;\ndefine( '${ NAME }', true );\n`,
			],
			[
				'a define() after a string that interpolates an array key',
				`$label = "Hi {$user["name"]}";\ndefine( '${ NAME }', true );\n`,
			],
			[ 'an uppercase DEFINE()', `DEFINE( '${ NAME }', true );\n` ],
			[ 'named arguments', `define( constant_name: '${ NAME }', value: true );\n` ],
			[
				'named arguments with the value first',
				`define( value: true, constant_name: '${ NAME }' );\n`,
			],
			[
				'a name built from string literals',
				"define( 'VIP_' . 'ACME_WIDGET' . '_LOADED', true );\n",
			],
			[
				'a define() after an attribute',
				`#[Deprecated]\nfunction acme_old() {}\ndefine( '${ NAME }', true );\n`,
			],
			[
				'a define() in a second PHP block',
				`?>\n<p>Don't open this file directly.</p>\n<?php\ndefine( '${ NAME }', true );\n`,
			],
		] )( 'passes with %s', ( _label, body ) => {
			const result = rule1( HEADER + body );

			expect( result?.message ).not.toContain( NAME );
			expect( result?.status ).toBe( 'pass' );
			expect( result?.details ).toContain( `acme-widget.php defines ${ NAME }.` );
		} );

		it.each( [
			[
				'only a class constant has the name',
				`final class Acme_Widget {\n\tpublic const ${ NAME } = true;\n}\n`,
				{},
			],
			[
				'only a test file defines it',
				'',
				{ 'tests/phpunit/loaded.php': `<?php\ndefine( '${ NAME }', true );\n` },
			],
			[
				'the define() is text inside a string in another file',
				'',
				{
					'inc/class-help.php': `<?php\nfinal class Help {\n\tconst TIP = "Add define( '${ NAME }', true ); to wp-config.php";\n}\n`,
				},
			],
			[
				'the define() is text inside a string in the entry file',
				`$tip = "Add define( '${ NAME }', true ); to wp-config.php";\n`,
				{},
			],
			[
				'the define() is commented out after a heredoc with an apostrophe',
				`$notice = <<<HTML\n<p>We can't find the config.</p>\nHTML;\n// define( '${ NAME }', true );\n`,
				{},
			],
			[ 'the define() is in a # comment', `# define( '${ NAME }', true );\n`, {} ],
			[ 'the define() is in a block comment', `/*\ndefine( '${ NAME }', true );\n*/\n`, {} ],
			[
				'the define() is inside a heredoc',
				`$tip = <<<TXT\ndefine( '${ NAME }', true );\nTXT;\n`,
				{},
			],
			[ 'the define() is in inline HTML', `?>\n<code>define( '${ NAME }', true );</code>\n`, {} ],
			[
				'a file-level const is in a namespace',
				`namespace Acme\\Widget;\n\nconst ${ NAME } = true;\n`,
				{},
			],
			[
				'a const is in a named namespace block',
				`namespace Acme\\Widget {\n\tconst ${ NAME } = true;\n}\n`,
				{},
			],
			[ 'define() is a method call', `$container->define( '${ NAME }', true );\n`, {} ],
			[ 'define() is a static method call', `Container::define( '${ NAME }', true );\n`, {} ],
			[ 'define() belongs to another namespace', `Acme\\define( '${ NAME }', true );\n`, {} ],
			[ 'the name is the second argument', `define( 'ACME_WIDGET_FLAG', '${ NAME }' );\n`, {} ],
			[
				'the name is built from a variable',
				`define( $prefix . '_LOADED', true );\ndefine( "VIP_{$slug}_LOADED", true );\n`,
				{},
			],
			[ 'the name is in lowercase', "define( 'vip_acme_widget_loaded', true );\n", {} ],
		] )( 'fails when %s', ( _label, body, extra ) => {
			const result = rule1( HEADER + body, extra );

			expect( result?.status ).toBe( 'fail' );
			expect( result?.message ).toContain( `acme-widget.php does not define ${ NAME }` );
		} );

		it( 'names the constant the entry file defines when it is not the slug-derived one', () => {
			const result = rule1( `${ HEADER }define( 'VIP_ACME_LOADED', true );\n`, {
				'inc/loaded.php': `<?php\ndefine( '${ NAME }', true );\n`,
			} );

			expect( result?.status ).toBe( 'fail' );
			expect( result?.message ).toContain( 'acme-widget.php defines VIP_ACME_LOADED' );
			expect( result?.message ).toContain( `checks ${ NAME }` );
		} );
	} );

	it( 'resolves npm-delegated e2e through package.json for rule 2', () => {
		const root = join( dir, 'npm-delegated' );
		mkdirSync( root, { recursive: true } );
		scaffoldConformant( root );
		// composer test -> `npm test`, and package.json test -> `playwright test`.
		writeFileSync(
			join( root, 'composer.json' ),
			JSON.stringify( {
				type: 'wordpress-plugin',
				autoload: { classmap: [ 'inc/' ] },
				scripts: { test: [ 'phpunit', 'npm test' ], 'validate-integration': 'x' },
			} )
		);

		expect( statusById( root )[ 'composer-test' ] ).toBe( 'pass' );
	} );

	it( 'does not accept no-op echo commands as tests for rule 2', () => {
		const root = join( dir, 'echo-tests' );
		mkdirSync( root, { recursive: true } );
		scaffoldConformant( root );
		writeFileSync(
			join( root, 'composer.json' ),
			JSON.stringify( {
				type: 'wordpress-plugin',
				autoload: { classmap: [ 'inc/' ] },
				scripts: { test: [ 'echo phpunit', 'echo npm test' ], 'validate-integration': 'x' },
			} )
		);

		expect( statusById( root )[ 'composer-test' ] ).toBe( 'fail' );
	} );

	it( 'does not let an echo-ed npm delegation smuggle in an e2e pass for rule 2', () => {
		// `echo npm test` is a no-op, so even though package.json test is a real
		// `playwright test`, it must not be expanded into a passing e2e run.
		const root = join( dir, 'echo-delegation' );
		mkdirSync( root, { recursive: true } );
		scaffoldConformant( root );
		writeFileSync(
			join( root, 'composer.json' ),
			JSON.stringify( {
				type: 'wordpress-plugin',
				autoload: { classmap: [ 'inc/' ] },
				scripts: { test: [ 'phpunit', 'echo npm test' ], 'validate-integration': 'x' },
			} )
		);

		expect( statusById( root )[ 'composer-test' ] ).toBe( 'fail' );
	} );

	it( 'passes rule 2 when test commands are prefixed with a banner echo', () => {
		const root = join( dir, 'banner-tests' );
		mkdirSync( root, { recursive: true } );
		scaffoldConformant( root );
		writeFileSync(
			join( root, 'composer.json' ),
			JSON.stringify( {
				type: 'wordpress-plugin',
				autoload: { classmap: [ 'inc/' ] },
				scripts: {
					test: [ '@test:unit', '@test:e2e' ],
					'test:unit': 'echo "Running PHPUnit" && phpunit',
					'test:e2e': 'echo "Running e2e" && playwright test',
					'validate-integration': 'x',
				},
			} )
		);

		expect( statusById( root )[ 'composer-test' ] ).toBe( 'pass' );
	} );

	it( 'accepts Behat as a documented test command for rule 8', () => {
		// Rule 8 shares Rule 2's runner vocabulary, so docs that name Behat
		// instead of a browser driver must still satisfy the test-command half.
		const root = join( dir, 'docs-behat' );
		mkdirSync( root, { recursive: true } );
		scaffoldConformant( root );
		writeFileSync(
			join( root, 'docs', 'integration.md' ),
			[
				'# Integration',
				'',
				'## Build and test',
				'Run `composer install`, then `behat --colors`.',
			].join( '\n' )
		);

		expect( statusById( root )[ 'build-test-commands-documented' ] ).toBe( 'pass' );
	} );

	it( 'accepts Behat as the e2e runner for rule 2', () => {
		// Behat drives a real WordPress install through WP-CLI, so it is valid
		// end-to-end evidence for an integration whose surface is CLI commands
		// or request handling rather than admin screens.
		const root = join( dir, 'e2e-behat' );
		mkdirSync( root, { recursive: true } );
		scaffoldConformant( root );
		writeFileSync(
			join( root, 'composer.json' ),
			JSON.stringify( {
				type: 'wordpress-plugin',
				autoload: { classmap: [ 'inc/' ] },
				scripts: {
					test: [ '@test:unit', '@test:behat' ],
					'test:unit': 'phpunit',
					'test:behat': 'behat --colors',
				},
			} )
		);

		expect( statusById( root )[ 'composer-test' ] ).toBe( 'pass' );
	} );

	it( 'accepts Behat invoked from vendor/bin for rule 2', () => {
		const root = join( dir, 'e2e-behat-vendor' );
		mkdirSync( root, { recursive: true } );
		scaffoldConformant( root );
		writeFileSync(
			join( root, 'composer.json' ),
			JSON.stringify( {
				type: 'wordpress-plugin',
				autoload: { classmap: [ 'inc/' ] },
				scripts: { test: [ 'phpunit', '@php ./vendor/bin/behat --colors' ] },
			} )
		);

		expect( statusById( root )[ 'composer-test' ] ).toBe( 'pass' );
	} );

	it( 'does not count a Behat name inside another command as an e2e run for rule 2', () => {
		const root = join( dir, 'e2e-behat-substring' );
		mkdirSync( root, { recursive: true } );
		scaffoldConformant( root );
		writeFileSync(
			join( root, 'composer.json' ),
			JSON.stringify( {
				type: 'wordpress-plugin',
				autoload: { classmap: [ 'inc/' ] },
				scripts: { test: [ 'phpunit', 'rm -rf behat-artifacts' ] },
			} )
		);

		expect( statusById( root )[ 'composer-test' ] ).toBe( 'fail' );
	} );

	it( 'does not count a runner name inside another command as an e2e run for rule 2', () => {
		// `rm -rf cypress-artifacts` mentions Cypress but runs no tests; it must
		// not satisfy the e2e requirement just by containing the runner name.
		const root = join( dir, 'e2e-substring' );
		mkdirSync( root, { recursive: true } );
		scaffoldConformant( root );
		writeFileSync(
			join( root, 'composer.json' ),
			JSON.stringify( {
				type: 'wordpress-plugin',
				autoload: { classmap: [ 'inc/' ] },
				scripts: { test: [ 'phpunit', 'rm -rf cypress-artifacts' ] },
			} )
		);

		expect( statusById( root )[ 'composer-test' ] ).toBe( 'fail' );
	} );

	it( 'passes rule 3 when a complete handoff manifest is present', () => {
		const root = join( dir, 'manifest-ok' );
		mkdirSync( root, { recursive: true } );
		scaffoldConformant( root );

		expect( statusById( root )[ 'handoff-manifest' ] ).toBe( 'pass' );
	} );

	it( 'fails rule 3 when the handoff manifest is missing', () => {
		const root = join( dir, 'manifest-missing' );
		mkdirSync( root, { recursive: true } );
		scaffoldConformant( root );
		rmSync( join( root, 'vip-manifest.yaml' ) );

		expect( statusById( root )[ 'handoff-manifest' ] ).toBe( 'fail' );
	} );

	it( 'fails rule 3 when a required manifest field is missing', () => {
		const root = join( dir, 'manifest-incomplete' );
		mkdirSync( root, { recursive: true } );
		scaffoldConformant( root );
		// Drop runtime_config.fields — VIP needs it to render and store the config.
		writeFileSync(
			join( root, 'vip-manifest.yaml' ),
			conformantManifest().replace( /\n {2}fields:[\s\S]*?(?=\ntelemetry:)/, '\n' )
		);

		const rule3 = validateIntegration( root ).results.find(
			result => result.id === 'handoff-manifest'
		);
		expect( rule3?.status ).toBe( 'fail' );
		expect( rule3?.details?.join( '\n' ) ).toMatch( /runtime_config/ );
	} );

	it( 'fails rule 3 when a v2 manifest declares runtime_config.constant_name', () => {
		const root = join( dir, 'manifest-constant-v2' );
		mkdirSync( root, { recursive: true } );
		scaffoldConformant( root );
		// The constant is derived from the slug in version 2; declaring it needs a
		// deprecated version 1 manifest.
		writeFileSync(
			join( root, 'vip-manifest.yaml' ),
			conformantManifest().replace(
				'runtime_config:\n',
				'runtime_config:\n  constant_name: VIP_ACME_WIDGET_CONFIG\n'
			)
		);

		const rule3 = validateIntegration( root ).results.find(
			result => result.id === 'handoff-manifest'
		);
		expect( rule3?.status ).toBe( 'fail' );
		expect( rule3?.details?.join( '\n' ) ).toMatch( /constant_name.*version 1/i );
	} );

	it.each( [ false, true ] )( 'warns for a v1 constant_name with config mismatch: %s', mismatch => {
		const root = join( dir, `manifest-deprecated-constant-${ mismatch }` );
		mkdirSync( root, { recursive: true } );
		scaffoldConformant( root );
		if ( mismatch ) {
			writeFileSync(
				join( root, 'inc', 'class-contract.php' ),
				"<?php\nfinal class Contract { public const REQUIRED_FIELDS = [ 'webhook_secret' ]; }\n"
			);
		}
		writeFileSync(
			join( root, 'vip-manifest.yaml' ),
			conformantManifest()
				.replace( 'manifest_version: 2', 'manifest_version: 1' )
				.replace(
					'runtime_config:\n',
					'runtime_config:\n  constant_name: VIP_ACME_WIDGET_CONFIG\n'
				)
		);

		const report = validateIntegration( root );
		const rule3 = report.results.find( result => result.id === 'handoff-manifest' );
		expect( rule3?.status ).toBe( 'warn' );
		expect( rule3?.details?.join( '\n' ) ).toMatch(
			/deprecated.*derived.*VIP_ACME_WIDGET_CONFIG/s
		);
		expect( /webhook_secret.*not declared/.test( rule3?.details?.join( '\n' ) ?? '' ) ).toBe(
			mismatch
		);
		expect( formatHumanReport( report ) ).toMatch( /deprecated.*derived.*VIP_ACME_WIDGET_CONFIG/s );
		// The deprecation window accepts it: conformance is not broken.
		expect( report.conformant ).toBe( true );
	} );

	it( 'fails rule 3 when a v1 constant_name differs from the derived name', () => {
		const root = join( dir, 'manifest-wrong-constant' );
		mkdirSync( root, { recursive: true } );
		scaffoldConformant( root );
		// A legacy name that does not follow the slug: the platform defines
		// VIP_ACME_WIDGET_CONFIG regardless, so the plugin would read nothing.
		writeFileSync(
			join( root, 'vip-manifest.yaml' ),
			conformantManifest()
				.replace( 'manifest_version: 2', 'manifest_version: 1' )
				.replace( 'runtime_config:\n', 'runtime_config:\n  constant_name: VIP_ACME_CONFIG\n' )
		);

		const rule3 = validateIntegration( root ).results.find(
			result => result.id === 'handoff-manifest'
		);
		expect( rule3?.status ).toBe( 'fail' );
		expect( rule3?.details?.join( '\n' ) ).toMatch(
			/"VIP_ACME_CONFIG" but the constant is derived from the slug as "VIP_ACME_WIDGET_CONFIG"/
		);
	} );

	it( 'fails rule 3 when a constant_name does not match VIP_*_CONFIG at all', () => {
		const root = join( dir, 'manifest-bad-constant' );
		mkdirSync( root, { recursive: true } );
		scaffoldConformant( root );
		writeFileSync(
			join( root, 'vip-manifest.yaml' ),
			conformantManifest()
				.replace( 'manifest_version: 2', 'manifest_version: 1' )
				.replace( 'runtime_config:\n', 'runtime_config:\n  constant_name: acme_widget\n' )
		);

		const rule3 = validateIntegration( root ).results.find(
			result => result.id === 'handoff-manifest'
		);
		expect( rule3?.status ).toBe( 'fail' );
		expect( rule3?.details?.join( '\n' ) ).toMatch( /constant_name is malformed/ );
	} );

	it( 'fails rule 3 when an enum config field declares no values', () => {
		const root = join( dir, 'manifest-enum' );
		mkdirSync( root, { recursive: true } );
		scaffoldConformant( root );
		writeFileSync(
			join( root, 'vip-manifest.yaml' ),
			conformantManifest().replace( /\n {6}values:[\s\S]*$/, '' )
		);

		const rule3 = validateIntegration( root ).results.find(
			result => result.id === 'handoff-manifest'
		);
		expect( rule3?.status ).toBe( 'fail' );
		expect( rule3?.details?.join( '\n' ) ).toMatch( /values/ );
	} );

	it( "fails rule 3 when a config field default breaks the field's own rules", () => {
		const root = join( dir, 'manifest-field-rules' );
		mkdirSync( root, { recursive: true } );
		scaffoldConformant( root );
		writeFileSync(
			join( root, 'vip-manifest.yaml' ),
			conformantManifest().replace(
				'      type: url\n',
				'      type: url\n      default: ftp://acme.example\n'
			)
		);

		const rule3 = validateIntegration( root ).results.find(
			result => result.id === 'handoff-manifest'
		);
		expect( rule3?.status ).toBe( 'fail' );
		expect( rule3?.details ).toEqual( [
			'runtime_config.fields.0.default must be an http(s) URL.',
		] );
	} );

	it( 'fails rule 3 when a manifest key is misspelled (unknown field)', () => {
		const root = join( dir, 'manifest-typo' );
		mkdirSync( root, { recursive: true } );
		scaffoldConformant( root );
		writeFileSync(
			join( root, 'vip-manifest.yaml' ),
			conformantManifest().replace( '    entry_file:', '    entryfile:' )
		);

		const rule3 = validateIntegration( root ).results.find(
			result => result.id === 'handoff-manifest'
		);
		expect( rule3?.status ).toBe( 'fail' );
		expect( rule3?.details?.join( '\n' ) ).toMatch( /unknown field "entryfile"/ );
	} );

	it( 'fails rule 4 when the plugin reads a constant other than the slug-derived one', () => {
		const root = join( dir, 'wrong-plugin-constant' );
		mkdirSync( root, { recursive: true } );
		scaffoldConformant( root );
		// The plugin follows the old convention of declaring its own name instead
		// of the slug-derived VIP_ACME_WIDGET_CONFIG the platform defines.
		writeFileSync(
			join( root, 'inc', 'class-config.php' ),
			"<?php\nfinal class Config {\n\tpublic const CONSTANT_NAME = 'VIP_ACME_CONFIG';\n}\n"
		);

		const rule4 = validateIntegration( root ).results.find(
			result => result.id === 'config-constant-documented'
		);
		expect( rule4?.status ).toBe( 'fail' );
		expect( rule4?.message ).toMatch( /derives the config constant VIP_ACME_WIDGET_CONFIG/ );
	} );

	it.each( [
		[ 'line', "// Previously: CONSTANT_NAME = 'VIP_ACME_CONFIG';" ],
		[ 'block', "/* Previously: CONSTANT_NAME = 'VIP_ACME_CONFIG'; */" ],
		[ 'hash', "# Previously: CONSTANT_NAME = 'VIP_ACME_CONFIG';" ],
	] )( 'ignores %s migration comments when detecting the config constant', ( kind, comment ) => {
		const root = join( dir, `migration-comment-${ kind }` );
		mkdirSync( root, { recursive: true } );
		scaffoldConformant( root );
		writeFileSync(
			join( root, 'inc', 'class-config.php' ),
			`<?php\nfinal class Config {\n${ comment }\npublic const CONSTANT_NAME = 'VIP_ACME_WIDGET_CONFIG';\n}\n`
		);

		const report = validateIntegration( root );
		expect( report.configChecksSkipped ).toBe( false );
		expect( report.results.find( result => result.id === 'config-constant-documented' ) ).toEqual(
			expect.objectContaining( {
				status: 'pass',
				message: 'Config constant VIP_ACME_WIDGET_CONFIG is referenced in code and documented.',
			} )
		);
	} );

	it( 'ignores comments when detecting a direct config constant reference', () => {
		const root = join( dir, 'direct-config-reference' );
		mkdirSync( root, { recursive: true } );
		scaffoldConformant( root );
		writeFileSync(
			join( root, 'inc', 'class-config.php' ),
			[
				'<?php',
				'// Previously VIP_ACME_CONFIG',
				'/* Previously VIP_OTHER_CONFIG */',
				'# Previously VIP_LEGACY_CONFIG',
				"$config = defined( 'VIP_ACME_WIDGET_CONFIG' ) ? VIP_ACME_WIDGET_CONFIG : [];",
			].join( '\n' )
		);

		const report = validateIntegration( root );
		expect( report.configChecksSkipped ).toBe( false );
		expect(
			report.results.find( result => result.id === 'config-constant-documented' )?.status
		).toBe( 'pass' );
	} );

	it.each( [ '//', '#' ] )(
		'preserves declarations after a %s line comment containing a block opener',
		marker => {
			const root = join( dir, `nested-comment-${ marker === '//' ? 'slash' : 'hash' }` );
			mkdirSync( root, { recursive: true } );
			scaffoldConformant( root );
			writeFileSync(
				join( root, 'inc', 'class-config.php' ),
				[
					'<?php',
					'final class Config {',
					`${ marker } Requests under /api/* use this config.`,
					"public const CONSTANT_NAME = 'VIP_ACME_CONFIG';",
					'/** Method docs */',
					'public function is_available(): bool { return defined( self::CONSTANT_NAME ); }',
					'}',
				].join( '\n' )
			);

			const report = validateIntegration( root );
			expect( report.configChecksSkipped ).toBe( false );
			expect( report.results.find( result => result.id === 'config-constant-documented' ) ).toEqual(
				expect.objectContaining( {
					status: 'fail',
					message: expect.stringContaining(
						'but the plugin references VIP_ACME_CONFIG'
					) as jest.AsymmetricMatcher,
				} )
			);
		}
	);

	it.each( [
		[ 'single-quoted URL', "'//cdn.acme.example'" ],
		[ 'double-quoted URL', '"//cdn.acme.example"' ],
		[ 'block delimiters', "'/* asset */'" ],
		[ 'hash delimiter', "'asset # fragment'" ],
		[ 'escaped single quote', String.raw`'asset\' // /* # value'` ],
		[ 'escaped double quote', String.raw`"asset\" // /* # value"` ],
		[ 'escaped backslash', String.raw`'asset\\'` ],
	] )( 'preserves a config reference after a %s string', ( kind, literal ) => {
		const root = join( dir, `quoted-comment-${ kind.replaceAll( ' ', '-' ) }` );
		mkdirSync( root, { recursive: true } );
		scaffoldConformant( root );
		rmSync( join( root, 'docs', 'integration.md' ) );
		writeFileSync(
			join( root, 'inc', 'class-config.php' ),
			[
				'<?php',
				`$config = array_merge( [ 'asset_url' => ${ literal } ], VIP_ACME_WIDGET_CONFIG );`,
				"/* CONSTANT_NAME = 'VIP_LEGACY_CONFIG'; */",
				"// CONSTANT_NAME = 'VIP_OTHER_CONFIG';",
			].join( '\n' )
		);

		const report = validateIntegration( root );
		expect( report.configChecksSkipped ).toBe( false );
		expect( report.results.find( result => result.id === 'config-constant-documented' ) ).toEqual(
			expect.objectContaining( {
				status: 'fail',
				message:
					'Config constant VIP_ACME_WIDGET_CONFIG is used in code but not documented in README/docs.',
			} )
		);
	} );

	it( 'does not flag skipped config checks when the manifest declares no fields', () => {
		const root = join( dir, 'no-settings' );
		mkdirSync( root, { recursive: true } );
		scaffoldConformant( root );
		rmSync( join( root, 'inc', 'class-config.php' ) );
		writeFileSync(
			join( root, 'vip-manifest.yaml' ),
			conformantManifest().replace( /\n {2}fields:[\s\S]*?(?=\ntelemetry:)/, '\n  fields: []' )
		);

		const report = validateIntegration( root );
		expect( report.conformant ).toBe( true );
		expect( report.results.find( check => check.rule === 3 )?.status ).toBe( 'pass' );
		expect( report.configChecksSkipped ).toBe( false );
		for ( const result of report.results.filter( check => [ 4, 5, 6 ].includes( check.rule ) ) ) {
			expect( result.status ).toBe( 'not_applicable' );
			expect( result.message ).toContain( 'declares no config fields' );
		}
		expect( formatHumanReport( report ) ).not.toContain( 'did NOT run' );
	} );

	it( 'still runs the config checks when a plugin with no fields reads the constant', () => {
		const root = join( dir, 'no-settings-reads-constant' );
		mkdirSync( root, { recursive: true } );
		scaffoldConformant( root );
		writeFileSync(
			join( root, 'vip-manifest.yaml' ),
			conformantManifest().replace( /\n {2}fields:[\s\S]*?(?=\ntelemetry:)/, '\n  fields: []' )
		);

		const report = validateIntegration( root );
		expect( report.configChecksSkipped ).toBe( false );
		for ( const result of report.results.filter( check => [ 4, 5, 6 ].includes( check.rule ) ) ) {
			expect( result.status ).not.toBe( 'not_applicable' );
		}
	} );

	it.each( [ 'removed', 'comments-only' ] )(
		'skips config checks and warns when the config reference is %s despite a manifest slug',
		scenario => {
			const root = join( dir, `undetected-config-${ scenario }` );
			mkdirSync( root, { recursive: true } );
			scaffoldConformant( root );
			const configFile = join( root, 'inc', 'class-config.php' );
			if ( scenario === 'removed' ) {
				rmSync( configFile );
			} else {
				writeFileSync(
					configFile,
					[
						'<?php',
						"// CONSTANT_NAME = 'VIP_ACME_WIDGET_CONFIG';",
						'/* VIP_ACME_WIDGET_CONFIG */',
						'# VIP_ACME_WIDGET_CONFIG',
					].join( '\n' )
				);
			}

			const report = validateIntegration( root );
			expect( report.configChecksSkipped ).toBe( true );
			for ( const result of report.results.filter( check => [ 4, 5, 6 ].includes( check.rule ) ) ) {
				expect( result.status ).toBe( 'not_applicable' );
				expect( result.message ).toContain( 'No runtime config constant detected' );
			}
			expect( formatHumanReport( report ) ).toContain(
				'Config checks (rules 4-6) did NOT run — no runtime config constant was detected.'
			);
		}
	);

	it( 'rejects a YAML alias bomb manifest fast instead of hanging (rule 3)', () => {
		const root = join( dir, 'manifest-alias-bomb' );
		mkdirSync( root, { recursive: true } );
		scaffoldConformant( root );
		writeFileSync(
			join( root, 'vip-manifest.yaml' ),
			[
				'manifest_version: 1',
				'a: &a ["x","x","x","x","x","x","x","x","x"]',
				'b: &b [*a,*a,*a,*a,*a,*a,*a,*a,*a]',
				'c: &c [*b,*b,*b,*b,*b,*b,*b,*b,*b]',
				'd: &d [*c,*c,*c,*c,*c,*c,*c,*c,*c]',
				'e: &e [*d,*d,*d,*d,*d,*d,*d,*d,*d]',
				'f: &f [*e,*e,*e,*e,*e,*e,*e,*e,*e]',
				'g: &g [*f,*f,*f,*f,*f,*f,*f,*f,*f]',
				'h: &h [*g,*g,*g,*g,*g,*g,*g,*g,*g]',
				'i: &i [*h,*h,*h,*h,*h,*h,*h,*h,*h]',
			].join( '\n' )
		);

		const start = Date.now();
		const rule3 = validateIntegration( root ).results.find(
			result => result.id === 'handoff-manifest'
		);
		// The old code walked the expanded alias tree and burned tens of seconds;
		// rejecting at parse time must return effectively instantly.
		expect( Date.now() - start ).toBeLessThan( 2000 );
		expect( rule3?.status ).toBe( 'fail' );
		expect( rule3?.message ).toMatch( /could not be read as YAML/ );
	} );

	it( 'fails rule 3 when manifest_kind is wrong', () => {
		const root = join( dir, 'manifest-kind' );
		mkdirSync( root, { recursive: true } );
		scaffoldConformant( root );
		writeFileSync(
			join( root, 'vip-manifest.yaml' ),
			conformantManifest().replace( 'vip-integration-handoff', 'something-else' )
		);

		const rule3 = validateIntegration( root ).results.find(
			result => result.id === 'handoff-manifest'
		);
		expect( rule3?.status ).toBe( 'fail' );
		expect( rule3?.details?.join( '\n' ) ).toMatch( /manifest_kind must be/ );
	} );

	it( 'fails rule 3 when the documentation section is missing', () => {
		const root = join( dir, 'manifest-no-docs' );
		mkdirSync( root, { recursive: true } );
		scaffoldConformant( root );
		writeFileSync(
			join( root, 'vip-manifest.yaml' ),
			conformantManifest().replace(
				'documentation:\n  public_url: https://acme.example/docs/widget\n  support_url: https://acme.example/docs/widget/support\n',
				''
			)
		);

		const rule3 = validateIntegration( root ).results.find(
			result => result.id === 'handoff-manifest'
		);
		expect( rule3?.status ).toBe( 'fail' );
		expect( rule3?.details?.join( '\n' ) ).toMatch( /missing required field "documentation"/ );
	} );

	it( 'fails rule 3 when documentation.public_url is not a URL', () => {
		const root = join( dir, 'manifest-bad-doc-url' );
		mkdirSync( root, { recursive: true } );
		scaffoldConformant( root );
		writeFileSync(
			join( root, 'vip-manifest.yaml' ),
			conformantManifest().replace( 'https://acme.example/docs/widget/support', 'not-a-url' )
		);

		const rule3 = validateIntegration( root ).results.find(
			result => result.id === 'handoff-manifest'
		);
		expect( rule3?.status ).toBe( 'fail' );
		expect( rule3?.details?.join( '\n' ) ).toMatch( /support_url is malformed/ );
	} );

	it( 'fails rule 3 when the telemetry prefix does not end in an underscore', () => {
		const root = join( dir, 'manifest-bad-telemetry' );
		mkdirSync( root, { recursive: true } );
		scaffoldConformant( root );
		writeFileSync(
			join( root, 'vip-manifest.yaml' ),
			conformantManifest().replace( 'prefix: acmewidget_', 'prefix: acmewidget' )
		);

		const rule3 = validateIntegration( root ).results.find(
			result => result.id === 'handoff-manifest'
		);
		expect( rule3?.status ).toBe( 'fail' );
		expect( rule3?.details?.join( '\n' ) ).toMatch( /prefix is malformed/ );
	} );

	it( 'fails rule 3 when the telemetry prefix is more than one word', () => {
		const root = join( dir, 'manifest-multi-word-telemetry' );
		mkdirSync( root, { recursive: true } );
		scaffoldConformant( root );
		writeFileSync(
			join( root, 'vip-manifest.yaml' ),
			conformantManifest().replace( 'prefix: acmewidget_', 'prefix: acme_widget_' )
		);

		const rule3 = validateIntegration( root ).results.find(
			result => result.id === 'handoff-manifest'
		);
		expect( rule3?.status ).toBe( 'fail' );
		expect( rule3?.details?.join( '\n' ) ).toMatch( /prefix is malformed/ );
	} );

	it( 'passes rule 3 with no telemetry section (telemetry is optional)', () => {
		const root = join( dir, 'manifest-no-telemetry' );
		mkdirSync( root, { recursive: true } );
		scaffoldConformant( root );
		writeFileSync(
			join( root, 'vip-manifest.yaml' ),
			conformantManifest().replace(
				'telemetry:\n  prefix: acmewidget_\n  default_properties:\n    - plugin_version\n  events:\n    - name: acmewidget_sync_started\n      type: tracks\n      trigger: A sync starts.\n      properties:\n        - trigger\n',
				''
			)
		);

		expect( statusById( root )[ 'handoff-manifest' ] ).toBe( 'pass' );
	} );

	it( 'fails rule 3 when release.plugin_version is not semver', () => {
		const root = join( dir, 'manifest-bad-version' );
		mkdirSync( root, { recursive: true } );
		scaffoldConformant( root );
		writeFileSync(
			join( root, 'vip-manifest.yaml' ),
			conformantManifest().replace( 'plugin_version: 1.0.0', 'plugin_version: v1' )
		);

		const rule3 = validateIntegration( root ).results.find(
			result => result.id === 'handoff-manifest'
		);
		expect( rule3?.status ).toBe( 'fail' );
		expect( rule3?.details?.join( '\n' ) ).toMatch( /plugin_version is malformed/ );
	} );

	it( 'passes rule 3 when a config field declares autogen and note', () => {
		const root = join( dir, 'manifest-autogen' );
		mkdirSync( root, { recursive: true } );
		scaffoldConformant( root );
		writeFileSync(
			join( root, 'vip-manifest.yaml' ),
			conformantManifest().replace(
				'    - key: api_base_url\n      label: API base URL\n      type: url\n      required: true',
				'    - key: api_base_url\n      label: API base URL\n      type: url\n      required: true\n      autogen: false\n      note: Provided by the vendor.'
			)
		);

		expect( statusById( root )[ 'handoff-manifest' ] ).toBe( 'pass' );
	} );

	it( 'fails rule 3 when autogen is not a boolean', () => {
		const root = join( dir, 'manifest-bad-autogen' );
		mkdirSync( root, { recursive: true } );
		scaffoldConformant( root );
		writeFileSync(
			join( root, 'vip-manifest.yaml' ),
			conformantManifest().replace(
				'      required: true\n    - key: sync_mode',
				'      required: true\n      autogen: not-a-bool\n    - key: sync_mode'
			)
		);

		const rule3 = validateIntegration( root ).results.find(
			result => result.id === 'handoff-manifest'
		);
		expect( rule3?.status ).toBe( 'fail' );
		expect( rule3?.details?.join( '\n' ) ).toMatch( /autogen/ );
	} );

	it( 'fails rule 3 when the manifest still has an init placeholder', () => {
		const root = join( dir, 'manifest-placeholder' );
		mkdirSync( root, { recursive: true } );
		scaffoldConformant( root );
		writeFileSync(
			join( root, 'vip-manifest.yaml' ),
			conformantManifest().replace(
				'support_contact: support@acme.example',
				'support_contact: REPLACE_ME'
			)
		);

		const rule3 = validateIntegration( root ).results.find(
			result => result.id === 'handoff-manifest'
		);
		expect( rule3?.status ).toBe( 'fail' );
		expect( rule3?.details?.join( '\n' ) ).toMatch( /support_contact.*REPLACE_ME/ );
	} );

	it( 'does not flag a real value that merely embeds the placeholder token', () => {
		const root = join( dir, 'manifest-placeholder-embedded' );
		mkdirSync( root, { recursive: true } );
		scaffoldConformant( root );
		writeFileSync(
			join( root, 'vip-manifest.yaml' ),
			conformantManifest().replace(
				'changelog: Initial release.',
				'changelog: Removed the REPLACE_ME_TOKEN debug flag.'
			)
		);

		expect( statusById( root )[ 'handoff-manifest' ] ).toBe( 'pass' );
	} );

	it( 'warns without blocking conformance when a REQUIRED_FIELDS key is missing from the manifest', () => {
		const root = join( dir, 'manifest-config-missing' );
		mkdirSync( root, { recursive: true } );
		scaffoldConformant( root );
		writeFileSync(
			join( root, 'inc', 'class-config.php' ),
			"<?php\nfinal class Config {\n\tpublic const CONSTANT_NAME = 'VIP_ACME_WIDGET_CONFIG';\n\tpublic const REQUIRED_FIELDS = [ 'api_base_url', 'webhook_secret' ];\n}\n"
		);

		const report = validateIntegration( root );
		const rule3 = report.results.find( result => result.id === 'handoff-manifest' );
		expect( rule3?.status ).toBe( 'warn' );
		expect( rule3?.details?.join( '\n' ) ).toMatch( /webhook_secret.*not declared/ );
		// The cross-check is heuristic, so it must not fail an otherwise-conformant integration.
		expect( report.conformant ).toBe( true );
	} );

	it( 'warns without blocking conformance when a SENSITIVE_FIELDS key is not typed secret', () => {
		const root = join( dir, 'manifest-config-secret' );
		mkdirSync( root, { recursive: true } );
		scaffoldConformant( root );
		writeFileSync(
			join( root, 'inc', 'class-config.php' ),
			"<?php\nfinal class Config {\n\tpublic const CONSTANT_NAME = 'VIP_ACME_WIDGET_CONFIG';\n\tpublic const SENSITIVE_FIELDS = [ 'api_base_url' ];\n}\n"
		);

		const report = validateIntegration( root );
		const rule3 = report.results.find( result => result.id === 'handoff-manifest' );
		expect( rule3?.status ).toBe( 'warn' );
		expect( rule3?.details?.join( '\n' ) ).toMatch( /api_base_url.*secret/ );
		expect( report.conformant ).toBe( true );
	} );

	it( 'passes rule 3 when the config contract matches the manifest', () => {
		const root = join( dir, 'manifest-config-ok' );
		mkdirSync( root, { recursive: true } );
		scaffoldConformant( root );
		writeFileSync(
			join( root, 'inc', 'class-config.php' ),
			"<?php\nfinal class Config {\n\tpublic const CONSTANT_NAME = 'VIP_ACME_WIDGET_CONFIG';\n\tpublic const REQUIRED_FIELDS = [ 'api_base_url' ];\n}\n"
		);

		expect( statusById( root )[ 'handoff-manifest' ] ).toBe( 'pass' );
	} );

	it( 'ignores a REQUIRED_FIELDS mention that lives only in a PHP comment', () => {
		const root = join( dir, 'manifest-config-comment' );
		mkdirSync( root, { recursive: true } );
		scaffoldConformant( root );
		writeFileSync(
			join( root, 'inc', 'class-config.php' ),
			"<?php\n/**\n * Example: REQUIRED_FIELDS = [ 'webhook_secret' ] would force that key.\n */\nfinal class Config {\n\t// SENSITIVE_FIELDS = [ 'api_base_url' ] is documented here, not declared.\n\tpublic const CONSTANT_NAME = 'VIP_ACME_WIDGET_CONFIG';\n\tpublic const REQUIRED_FIELDS = [ 'api_base_url' ];\n}\n"
		);

		expect( statusById( root )[ 'handoff-manifest' ] ).toBe( 'pass' );
	} );

	it( 'ignores an unrelated constant whose name ends in REQUIRED_FIELDS', () => {
		const root = join( dir, 'manifest-config-suffix' );
		mkdirSync( root, { recursive: true } );
		scaffoldConformant( root );
		// Sorts before class-config.php, so first-match order would pick it up.
		writeFileSync(
			join( root, 'inc', 'aaa-flags.php' ),
			"<?php\nfinal class Flags {\n\tpublic const CUSTOM_REQUIRED_FIELDS = [ 'ghost_field' ];\n\tpublic const APP_SENSITIVE_FIELDS = [ 'api_base_url' ];\n}\n"
		);
		writeFileSync(
			join( root, 'inc', 'class-config.php' ),
			"<?php\nfinal class Config {\n\tpublic const CONSTANT_NAME = 'VIP_ACME_WIDGET_CONFIG';\n\tpublic const REQUIRED_FIELDS = [ 'api_base_url' ];\n}\n"
		);

		expect( statusById( root )[ 'handoff-manifest' ] ).toBe( 'pass' );
	} );

	it( 'reads a double-quoted config contract', () => {
		const root = join( dir, 'manifest-config-double-quote' );
		mkdirSync( root, { recursive: true } );
		scaffoldConformant( root );
		writeFileSync(
			join( root, 'inc', 'class-config.php' ),
			'<?php\nfinal class Config {\n\tpublic const CONSTANT_NAME = "VIP_ACME_WIDGET_CONFIG";\n\tpublic const REQUIRED_FIELDS = [ "webhook_secret" ];\n}\n'
		);

		const rule3 = validateIntegration( root ).results.find(
			result => result.id === 'handoff-manifest'
		);
		expect( rule3?.status ).toBe( 'warn' );
		expect( rule3?.details?.join( '\n' ) ).toMatch( /webhook_secret.*not declared/ );
	} );

	it( 'fails rule 7 when compatibility is only prose, with no CI matrix', () => {
		const root = join( dir, 'no-ci' );
		mkdirSync( join( root, 'docs' ), { recursive: true } );
		scaffoldConformant( root );
		rmSync( join( root, '.github' ), { recursive: true, force: true } );
		writeFileSync(
			join( root, 'docs', 'compat.md' ),
			'Tested against WordPress 6.9 and 7.0, PHP 8.2, 8.3, 8.4, 8.5. Install the latest release.'
		);

		expect( statusById( root )[ 'compatibility-matrix' ] ).toBe( 'fail' );
	} );

	it( 'does not count `runs-on: ubuntu-latest` as WordPress 7.0 evidence', () => {
		const root = join( dir, 'ubuntu-latest' );
		mkdirSync( root, { recursive: true } );
		scaffoldConformant( root );
		// A matrix that covers 6.9 and the PHP range but expresses no WP 7.0 or
		// `wp: latest` — only an unrelated `runs-on: ubuntu-latest` runner label.
		writeFileSync(
			join( root, '.github', 'workflows', 'unit-tests.yml' ),
			[
				'jobs:',
				'  test:',
				'    runs-on: ubuntu-latest',
				'    strategy:',
				'      matrix:',
				'        config:',
				"          - { wp: 6.9.x, php: '8.2' }",
				"          - { wp: 6.9.x, php: '8.3' }",
				"          - { wp: 6.9.x, php: '8.4' }",
				"          - { wp: 6.9.x, php: '8.5' }",
			].join( '\n' )
		);

		const rule7 = validateIntegration( root ).results.find(
			result => result.id === 'compatibility-matrix'
		);
		expect( rule7?.status ).toBe( 'fail' );
		expect( rule7?.message ).toMatch( /WordPress 7\.0/ );
	} );

	it( 'accepts `wp: latest` in the matrix as WordPress 7.0 evidence', () => {
		const root = join( dir, 'wp-latest' );
		mkdirSync( root, { recursive: true } );
		scaffoldConformant( root );
		writeFileSync(
			join( root, '.github', 'workflows', 'unit-tests.yml' ),
			[
				'jobs:',
				'  test:',
				'    runs-on: ubuntu-latest',
				'    strategy:',
				'      matrix:',
				'        config:',
				"          - { wp: 6.9.x, php: '8.2' }",
				"          - { wp: latest, php: '8.3' }",
				"          - { wp: latest, php: '8.4' }",
				"          - { wp: latest, php: '8.5' }",
			].join( '\n' )
		);

		expect( statusById( root )[ 'compatibility-matrix' ] ).toBe( 'pass' );
	} );

	it( 'does not count a non-php version token as PHP coverage for rule 7', () => {
		const root = join( dir, 'php-scoping' );
		mkdirSync( root, { recursive: true } );
		scaffoldConformant( root );
		// mysql:8.4 and a node 18.5 matrix must not be read as PHP 8.4 / 8.5.
		writeFileSync(
			join( root, '.github', 'workflows', 'unit-tests.yml' ),
			[
				'jobs:',
				'  test:',
				'    services:',
				'      db:',
				'        image: mysql:8.4',
				'    strategy:',
				'      matrix:',
				'        node-version: [ 18.2, 18.5 ]',
				'        config:',
				"          - { wp: 6.9.x, php: '8.2' }",
				"          - { wp: 7.0, php: '8.3' }",
			].join( '\n' )
		);

		const rule7 = validateIntegration( root ).results.find(
			result => result.id === 'compatibility-matrix'
		);
		expect( rule7?.status ).toBe( 'fail' );
		expect( rule7?.message ).toMatch( /PHP 8\.4/ );
		expect( rule7?.message ).toMatch( /PHP 8\.5/ );
	} );

	it( 'accepts a PHP matrix written as a YAML flow array for rule 7', () => {
		const root = join( dir, 'php-flow-array' );
		mkdirSync( root, { recursive: true } );
		scaffoldConformant( root );
		writeFileSync(
			join( root, '.github', 'workflows', 'unit-tests.yml' ),
			[
				'jobs:',
				'  test:',
				'    strategy:',
				'      matrix:',
				'        wp: [6.9, 7.0]',
				'        php: [8.2, 8.3, 8.4, 8.5]',
			].join( '\n' )
		);

		expect( statusById( root )[ 'compatibility-matrix' ] ).toBe( 'pass' );
	} );

	it( 'accepts a PHP matrix written as a YAML block sequence for rule 7', () => {
		const root = join( dir, 'php-block-sequence' );
		mkdirSync( root, { recursive: true } );
		scaffoldConformant( root );
		writeFileSync(
			join( root, '.github', 'workflows', 'unit-tests.yml' ),
			[
				'jobs:',
				'  test:',
				'    strategy:',
				'      matrix:',
				'        wp: [6.9, 7.0]',
				'        php-version:',
				"          - '8.2'",
				"          - '8.3'",
				"          - '8.4'",
				"          - '8.5'",
			].join( '\n' )
		);

		expect( statusById( root )[ 'compatibility-matrix' ] ).toBe( 'pass' );
	} );

	it( 'fails rule 7 when 6.9/7.0 sit against a non-WordPress key (no WP evidence)', () => {
		const root = join( dir, 'php-wp-unscoped' );
		mkdirSync( root, { recursive: true } );
		scaffoldConformant( root );
		// `node: [6.9, 7.0]` is not WordPress evidence — Rule 7 must not read it as
		// WP coverage just because the tokens appear somewhere in the workflow.
		writeFileSync(
			join( root, '.github', 'workflows', 'unit-tests.yml' ),
			[
				'jobs:',
				'  test:',
				'    strategy:',
				'      matrix:',
				'        node: [6.9, 7.0]',
				'        php: [8.2, 8.3, 8.4, 8.5]',
			].join( '\n' )
		);

		const rule7 = validateIntegration( root ).results.find(
			result => result.id === 'compatibility-matrix'
		);
		expect( rule7?.status ).toBe( 'fail' );
		expect( rule7?.message ).toMatch( /WordPress 6\.9/ );
		expect( rule7?.message ).toMatch( /WordPress 7\.0/ );
	} );

	it( 'accepts the `php-versions` (plural) matrix key for rule 7', () => {
		const root = join( dir, 'php-versions-plural' );
		mkdirSync( root, { recursive: true } );
		scaffoldConformant( root );
		writeFileSync(
			join( root, '.github', 'workflows', 'unit-tests.yml' ),
			[
				'jobs:',
				'  test:',
				'    strategy:',
				'      matrix:',
				'        wp: [6.9, 7.0]',
				"        php-versions: ['8.2', '8.3', '8.4', '8.5']",
			].join( '\n' )
		);

		expect( statusById( root )[ 'compatibility-matrix' ] ).toBe( 'pass' );
	} );

	it( 'does not count PHP versions that only appear in a trailing comment', () => {
		const root = join( dir, 'php-comment' );
		mkdirSync( root, { recursive: true } );
		scaffoldConformant( root );
		// 8.5 only appears in a comment — it must not count as coverage.
		writeFileSync(
			join( root, '.github', 'workflows', 'unit-tests.yml' ),
			[
				'jobs:',
				'  test:',
				'    strategy:',
				'      matrix:',
				'        wp: [6.9, 7.0]',
				'        php: [8.2, 8.3, 8.4] # 8.5 dropped for now',
			].join( '\n' )
		);

		const rule7 = validateIntegration( root ).results.find(
			result => result.id === 'compatibility-matrix'
		);
		expect( rule7?.status ).toBe( 'fail' );
		expect( rule7?.message ).toMatch( /PHP 8\.5/ );
	} );

	it( 'warns (not passes) rule 7 when a structured compatibility exception is claimed', () => {
		const root = join( dir, 'compat-exception' );
		mkdirSync( root, { recursive: true } );
		scaffoldConformant( root );
		rmSync( join( root, '.github' ), { recursive: true, force: true } );
		writeFileSync(
			join( root, 'composer.json' ),
			JSON.stringify( {
				type: 'wordpress-plugin',
				autoload: { classmap: [ 'inc/' ] },
				scripts: { test: [ 'phpunit', 'playwright test' ] },
				extra: { vip: { 'compatibility-exception': 'approved' } },
			} )
		);

		const report = validateIntegration( root );
		const rule7 = report.results.find( result => result.id === 'compatibility-matrix' );
		expect( rule7?.status ).toBe( 'warn' );
		// A claimed exception is a warning, so it must not break conformance.
		expect( report.conformant ).toBe( true );
	} );

	it( 'distinguishes a malformed composer.json from a missing one', () => {
		const root = join( dir, 'malformed' );
		mkdirSync( root, { recursive: true } );
		writeFileSync( join( root, 'composer.json' ), '{ "type": "wordpress-plugin", ' );
		writeFileSync( join( root, 'plugin.php' ), '<?php\n/** Plugin Name: M */\n' );

		const rule1 = validateIntegration( root ).results.find(
			result => result.id === 'loads-through-starter-kit'
		);
		expect( rule1?.status ).toBe( 'fail' );
		expect( rule1?.message ).toMatch( /not valid JSON/ );
	} );

	it( 'warns on rule 5 when config access is not guarded', () => {
		const root = join( dir, 'unguarded' );
		mkdirSync( join( root, 'docs' ), { recursive: true } );
		writeFileSync(
			join( root, 'widget.php' ),
			`<?php\n/** Plugin Name: W */\n$c = constant( 'VIP_WIDGET_CONFIG' );\necho $c['api_token'];\n`
		);
		writeFileSync( join( root, 'composer.json' ), JSON.stringify( { type: 'wordpress-plugin' } ) );
		writeFileSync( join( root, 'docs', 'x.md' ), 'Config: `VIP_WIDGET_CONFIG`' );

		expect( statusById( root )[ 'graceful-config-handling' ] ).toBe( 'warn' );
	} );

	it( 'recognizes an integration directory', () => {
		const root = join( dir, 'conformant' );
		expect( looksLikeIntegration( root ) ).toBe( true );
		expect( looksLikeIntegration( join( dir, 'does-not-exist' ) ) ).toBe( false );
	} );
} );
