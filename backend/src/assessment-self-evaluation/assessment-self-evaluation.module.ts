import { Module } from '@nestjs/common';
import { FhirModule } from '../fhir/fhir.module';
import { AssessmentSelfEvaluationController } from './assessment-self-evaluation.controller';

@Module({ imports: [FhirModule], controllers: [AssessmentSelfEvaluationController] })
export class AssessmentSelfEvaluationModule {}
