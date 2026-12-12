'use strict';

const path = require('node:path');
const { tests } = require('@iobroker/testing');

// Starts the adapter in a temporary js-controller and checks that it runs and does not crash
// (without sensors and without a Bluetooth controller)
tests.integration(path.join(__dirname, '..'));
