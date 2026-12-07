export interface AirlineBrand {
  readonly vertical: 'airlines';
  readonly name: string;
  readonly shortName: string;
  readonly host: string;
  readonly emailDomain: string;
  readonly flightPrefix: string;
  readonly loyaltyProgram: string;
}
export declare const AIRLINE: Readonly<AirlineBrand>;
export declare function airlineEmail(localPart: string): string;
export declare function flightNumber(n: number): string;
export declare const RETIRED_AIRLINE_NAMES: readonly string[];
export declare function findRetiredNames(text: string): string[];
