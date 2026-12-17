import { describeDoorLocation, awayPunchLabel, DoorBadgeService } from './door-badge.service';
import { ForbiddenException } from '@nestjs/common';
const config={latitude:14.7,longitude:-17.4,radiusMeters:100};
describe('Door badge position (described, never blocking)',()=>{
  it('is NEAR at the door',()=>expect(describeDoorLocation({...config,accuracy:10},config)).toMatchObject({status:'NEAR',distanceMeters:0,accuracyMeters:10,radiusMeters:100}));
  it('is NEAR inside the perimeter whatever the GPS accuracy',()=>expect(describeDoorLocation({latitude:14.7008,longitude:-17.4,accuracy:400},config)).toMatchObject({status:'NEAR',accuracyMeters:400}));
  it('is FAR outside the perimeter, with the distance',()=>{const where=describeDoorLocation({latitude:14.8,longitude:-17.4,accuracy:10},config);expect(where.status).toBe('FAR');expect((where as any).distanceMeters).toBeGreaterThan(11000);});
  it('is UNKNOWN without a position',()=>expect(describeDoorLocation({},config)).toEqual({status:'UNKNOWN',radiusMeters:100}));
  it('is UNKNOWN without a door position in the configuration',()=>expect(describeDoorLocation({...config,accuracy:10},{latitude:null,longitude:null,radiusMeters:100})).toEqual({status:'UNKNOWN',radiusMeters:100}));
  it.each([NaN,Infinity,91,'14.7',null])('is UNKNOWN for an invalid latitude %s',latitude=>expect(describeDoorLocation({latitude,longitude:-17.4,accuracy:10},config).status).toBe('UNKNOWN'));
  it('never throws, even on nonsense',()=>{for(const input of [null,undefined,{latitude:{},longitude:[]},{accuracy:-5,latitude:14.7,longitude:-17.4}])expect(()=>describeDoorLocation(input as any,config)).not.toThrow();});
  it('describes the away clocking for the audit',()=>{
    expect(awayPunchLabel({firstName:'Awa',lastName:'Ba'},'arrival',{status:'FAR',distanceMeters:420,accuracyMeters:35,radiusMeters:100})).toBe('Awa Ba · arrivée · hors du périmètre · à 420 m de la porte · précision 35 m · périmètre 100 m');
    expect(awayPunchLabel({firstName:'Awa',lastName:'Ba'},'departure',{status:'UNKNOWN',radiusMeters:100})).toBe('Awa Ba · départ · position indisponible · périmètre 100 m');
  });
  it('rejects non-teacher roles before accessing the database',async()=>{const prisma:any={$transaction:jest.fn()};await expect(new DoorBadgeService(prisma,{} as any).punch({code:'ASDOOR1:'+'a'.repeat(48),action:'arrival',...config,accuracy:10},{userId:'qa',username:'QA',roles:['COMPTABLE']})).rejects.toBeInstanceOf(ForbiddenException);expect(prisma.$transaction).not.toHaveBeenCalled();});
});
