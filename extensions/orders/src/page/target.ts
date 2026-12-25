import { readTarget } from '../target/run';
import { runInPage } from './host';

void runInPage('target', readTarget);
