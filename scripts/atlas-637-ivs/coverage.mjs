const hex = bytes => Array.from(bytes, x=>x.toString(16).padStart(2,'0')).join('');
export async function verify(bytes, expected) {
    if(hex(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)))!==expected) throw Error('digest mismatch');
}
function check(ok) { if (!ok) throw Error('invalid IVS data'); }
export function unpack(bytes, fontSHA) {
    const view = new DataView(bytes), u = new Uint8Array(bytes);
    check(view.getUint32(0)===0x49565331 && hex(u.slice(4,36))===fontSHA);
    const count=view.getUint32(36);
    check(count<=u.length-40 && count<=1000000);
    const rows=new Uint32Array(count);
    let pos=40, key=-1;
    for(let i=0;i<count;i++) {
        let n=0, step=1, b;
        do {
            check(pos<u.length && step<=2**28);
            b=u[pos++]; n+=(b&127)*step; step*=128;
        } while (b&128);
        check(n>=2 && (step===128 || b!==0));
        key+=Math.floor(n/2);
        const base=key%0x110000;
        check(key<0x110000*256 && !(base>=0xd800 && base<=0xdfff));
        rows[i]=key*2+(n&1);
    }
    check(pos===u.length);
    return {
        count, rows,
        lookup(id) {
            const x=id-0x110000;
            if (!Number.isInteger(x)||x<0||x>=256*0x110000) return null;
            const target=((x%256)*0x110000+Math.floor(x/256))*2;
            let l=0,r=count;
            while(l<r){const m=(l+r)>>>1;if(rows[m]<target)l=m+1;else r=m;}
            return l<count && (rows[l]&~1)===target ? (rows[l]&1?'default':'alternate') : null;
        }
    };
}
// Independent sfnt reader for verified standalone OTF inputs. FontTools builds
// the sidecar. This reader retains the direct non-default glyph ID for audits.
export function inspect(buffer) {
    const v=new DataView(buffer);
    const u16=p=>v.getUint16(p), u32=p=>v.getUint32(p), u24=p=>u16(p)*256+v.getUint8(p+2);
    check([0x4f54544f,0x10000].includes(u32(0)));
    let start=0,end=0;
    for(let i=0;i<u16(4);i++) {
        const t=12+16*i;
        if(u32(t)===0x636d6170){start=u32(t+8);end=start+u32(t+12);}
    }
    check(start && end<=buffer.byteLength && start+4+8*u16(start+2)<=end);
    const pairs=new Map(),seen=new Set();
    for(let i=0;i<u16(start+2);i++) {
        const p=start+u32(start+8+8*i);
        check(p+2<=end);
        if(u16(p)!==14 || seen.has(p))continue;
        seen.add(p);
        const limit=p+u32(p+2);
        check(limit<=end && p+10+11*u32(p+6)<=limit);
        for(let j=0;j<u32(p+6);j++){
            const q=p+10+11*j, vs=u24(q);
            check((vs>=0xfe00&&vs<=0xfe0f)||(vs>=0xe0100&&vs<=0xe01ef));
            const ord=vs<65536?vs-0xfe00:vs-0xe0100+16;
            for(const def of [true,false]){
                const off=u32(q+(def?3:7));
                if(!off)continue;
                const r=p+off,stride=def?4:5;
                check(r+4+stride*u32(r)<=limit);
                for(let k=0;k<u32(r);k++){
                    const b=r+4+k*stride, first=u24(b), last=first+(def?v.getUint8(b+3):0);
                    const gid=def?null:u16(b+3);
                    check(last<=0x10ffff && gid!==0);
                    for(let base=first;base<=last;base++){
                        const id=0x110000+base*256+ord;
                        check(!pairs.has(id) && pairs.size<1000000);
                        pairs.set(id,gid);
                    }
                }
            }
        }
    }
    return pairs;
}
export function compare(coverage, direct) {
    check(coverage.count===direct.size);
    for(const [id,gid] of direct)
        check(coverage.lookup(id)===(gid===null?'default':'alternate'));
}
