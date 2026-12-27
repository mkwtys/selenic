# @selenic/core

[![Actions Status](https://github.com/mkwtys/selenic/workflows/Node%20CI/badge.svg)](https://github.com/mkwtys/selenic/actions?query=workflow%3A%22Node+CI%22)
[![codecov](https://codecov.io/gh/mkwtys/selenic/branch/master/graph/badge.svg)](https://codecov.io/gh/mkwtys/selenic)
[![npm version](https://badge.fury.io/js/%40selenic%2Fcore.svg)](https://badge.fury.io/js/%40selenic%2Fcore)

> selenic is create license header of packages.

## Install

```sh
npm install @selenic/core
```

## Usage

```js
import { createLicenseHeader } from '@selenic/core'

createLicenseHeader({
  main: {
    name: 'main-package',
    license: 'MIT'
  },
  deps: {
    'dep-package': {
      name: 'dep-package',
      license: 'MIT'
    },
    'dep-package2': [
      {
        name: 'dep-package2',
        version: '1.0.0',
        license: 'MIT'
      },
      {
        name: 'dep-package2',
        version: '2.0.0',
        license: 'MIT'
      },
      {
        name: 'dep-package2',
        version: '3.0.0',
        license: 'ISC'
      }
    ]
  }
})

// /**
//  * @license
//  *
//  * main-package:
//  *   license: MIT
//  *
//  * dep-package:
//  *   license: MIT
//  *
//  * dep-package2:
//  *   version: 1.0.0, 2.0.0
//  *   license: MIT
//  *
//  *   version: 3.0.0
//  *   license: ISC
//  *
//  */
```

## CLI

To use `selenic` as a build tool, install it as a development dependency and run it from the project directory.

```sh
npm install --save-dev @selenic/core
npx selenic > licenses.js
```

The command prints a license header for the direct `dependencies` in `package.json` using their installed versions.
It skips private packages and writes nothing if there are no dependencies.
If a dependency is missing, the command exits with an error before printing the header.

## Related

- [@selenic/webpack-plugin](https://github.com/mkwtys/selenic-webpack-plugin) - webpack plugin for selenic

## License

MIT © [mkwtys](https://github.com/mkwtys)
