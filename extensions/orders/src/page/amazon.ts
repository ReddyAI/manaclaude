import { readAmazon } from '../amazon/run';
import { runInPage } from './host';

void runInPage('amazon', readAmazon);
