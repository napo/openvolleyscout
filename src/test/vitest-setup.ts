// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Waits of the component tests are longer than the library's one second: the whole suite runs many
 * files at once, and a slow machine made "findBy" give up before the screen had time to update.
 */
import { configure } from '@testing-library/react';

configure({ asyncUtilTimeout: 8000 });
