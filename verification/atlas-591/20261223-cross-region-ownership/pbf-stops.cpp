#include <bits/stdc++.h>
#include <zlib.h>
using namespace std; using I=int64_t; using U=uint64_t; using S=string_view;
struct P{S s; size_t i=0; bool end(){return i==s.size();} U v(){U x=0; for(int k=0;k<64;k+=7){if(i>=s.size())throw runtime_error("truncated varint"); U b=(unsigned char)s[i++];if(k==63&&b>1)throw runtime_error("overflow varint");x|=(b&127)<<k;if(b<128)return x;}throw runtime_error("overflow varint");} S get(U n){if(n>s.size()-i)throw runtime_error("short payload");S o=s.substr(i,n);i+=n;return o;} };
I zz(U v){return I(v>>1)^-I(v&1);}
struct F {int n,w; U v=0; S s;};
F next(P& p){U k=p.v(); F f{int(k>>3),int(k&7)}; if(!f.n)throw runtime_error("zero field"); switch(f.w){case 0:f.v=p.v();break;case 1:p.get(8);break;case 2:f.s=p.get(p.v());break;case 5:p.get(4);break;default:throw runtime_error("wire type");}return f;}
#define EACH(field, data) for(P p_##field{data}; !p_##field.end();) if(auto field=next(p_##field);true)

static void quote(S s) {
 cout<<'"'; for(unsigned char c:s) {if(c=='"'||c=='\\')cout<<'\\'<<c;else if(c<32){const char* h="0123456789abcdef";cout<<"\\u00"<<h[c>>4]<<h[c&15];}else cout<<c;} cout<<'"';
}
using Tags=vector<pair<S,S>>;
static S tag(const Tags& tags,S key){for(auto [k,v]:tags)if(k==key)return v;return {};}
static bool station(const Tags& t){
 const S r=tag(t,"railway"), p=tag(t,"public_transport");
 if(r=="station"||r=="halt"||r=="tram_stop")return true;
 if(p!="station")return false;
 for(S m:{"train","subway","light_rail","tram","monorail","funicular"})if(tag(t,m)=="yes")return true;
 return false;
}
static bool stop(const Tags& t){return tag(t,"public_transport")=="stop_position"||tag(t,"railway")=="stop";}
static bool rail(const Tags& t){S v=tag(t,"railway");return v=="rail"||v=="narrow_gauge"||v=="subway"||v=="light_rail"||v=="tram"||v=="monorail"||v=="funicular";}
static void emitTags(const Tags& t){cout<<",\"tags\":{";bool first=true;for(auto [k,v]:t){if(!first)cout<<',';first=false;quote(k);cout<<':';quote(v);}cout<<'}';}
static int64_t version(S info){EACH(f,info)if(f.n==1)return f.v;return 0;}
int main(int argc,char**argv){try{
 if(argc<2||argc>3||(argc==3&&string(argv[2])!="geometry"))throw runtime_error("usage: pbf-stops FILE [geometry]");ifstream in(argv[1],ios::binary);if(!in)throw runtime_error("open failed");
 const bool geometry=argc==3;unordered_set<I> wanted;I request;if(geometry)while(cin>>request)wanted.insert(request);
 cout<<setprecision(12);
 auto blob=[&](string& type,string &out){unsigned char h[4];in.read((char*)h,4);if(!in.gcount())return false;if(in.gcount()!=4)throw runtime_error("short header");U n=0;for(auto b:h)n=n*256+b;if(n==0||n>65536)throw runtime_error("bad header length");string bh(n,0);if(!in.read(bh.data(),n))throw runtime_error("short BlobHeader");n=0;type.clear();EACH(f,bh){if(f.n==1)type=f.s;if(f.n==3)n=f.v;}if(n==0||n>64*1024*1024)throw runtime_error("bad blob length");string b(n,0);if(!in.read(b.data(),n))throw runtime_error("short Blob");S raw,z;U r=0;EACH(f,b){if(f.n==1)raw=f.s;if(f.n==2)r=f.v;if(f.n==3)z=f.s;}if(!raw.empty())out=raw;else{if(z.empty()||!r||r>64*1024*1024)throw runtime_error("unsupported blob");out.resize(r);uLongf l=r;if(uncompress((Bytef*)out.data(),&l,(const Bytef*)z.data(),z.size())!=Z_OK||l!=r)throw runtime_error("bad zlib");}return true;};

 string type,bytes;bool header=false;
 while(blob(type,bytes)){
  if(type=="OSMHeader"){header=true;EACH(f,bytes){if(f.n==4&&f.s!="OsmSchema-V0.6"&&f.s!="DenseNodes"&&f.s!="HistoricalInformation"&&f.s!="LocationsOnWays")throw runtime_error("unsupported required feature"); if(f.n==32)cerr<<"source_timestamp "<<f.v<<'\n';if(f.n==33)cerr<<"source_sequence "<<f.v<<'\n';}continue;}
  if(type!="OSMData")continue;
  vector<S> groups,st;I gran=100,lo=0,la=0;
  EACH(f,bytes){if(f.n==1){EACH(q,f.s)if(q.n==1)st.push_back(q.s);}if(f.n==2)groups.push_back(f.s);if(f.n==17)gran=f.v;if(f.n==19)la=f.v;if(f.n==20)lo=f.v;}
  auto readTags=[&](S ks,S vs){Tags t;P k{ks},v{vs};while(!k.end()){if(v.end())throw runtime_error("tag mismatch");U K=k.v(),V=v.v();t.emplace_back(st.at(K),st.at(V));}if(!v.end())throw runtime_error("tag mismatch");return t;};
  auto node=[&](I id,I lat,I lon,I v,const Tags& t){if(geometry){if(wanted.count(id))cout<<id<<' '<<(lon*gran+lo)*1e-9<<' '<<(lat*gran+la)*1e-9<<'\n';return;}if(!station(t)&&!stop(t))return;cout<<"{\"type\":\"node\",\"id\":"<<id<<",\"version\":"<<v<<",\"lat\":"<<(lat*gran+la)*1e-9<<",\"lon\":"<<(lon*gran+lo)*1e-9;emitTags(t);cout<<"}\n";};
  for(S g:groups)EACH(obj,g){
   if(obj.n==1){I id=0,x=0,y=0,v=0;S ks,vs;EACH(f,obj.s){if(f.n==1)id=zz(f.v);if(f.n==2)ks=f.s;if(f.n==3)vs=f.s;if(f.n==4)v=version(f.s);if(f.n==8)y=zz(f.v);if(f.n==9)x=zz(f.v);}node(id,y,x,v,readTags(ks,vs));}
   if(obj.n==2){S ids,xs,ys,kv,vs;EACH(f,obj.s){if(f.n==1)ids=f.s;if(f.n==5){EACH(q,f.s)if(q.n==1)vs=q.s;}if(f.n==8)ys=f.s;if(f.n==9)xs=f.s;if(f.n==10)kv=f.s;}P i{ids},x{xs},y{ys},k{kv},v{vs};I id=0,lon=0,lat=0;while(!i.end()){id+=zz(i.v());lon+=zz(x.v());lat+=zz(y.v());I V=v.end()?0:v.v();Tags t;if(!k.end()){U n;while((n=k.v())!=0){U val=k.v();t.emplace_back(st.at(n),st.at(val));}}node(id,lat,lon,V,t);}if(!x.end()||!y.end()||!k.end()||!v.end())throw runtime_error("dense inconsistent");}
   if(!geometry&&obj.n==3){I id=0,v=0;S ks,vs,rs;EACH(f,obj.s){if(f.n==1)id=f.v;if(f.n==2)ks=f.s;if(f.n==3)vs=f.s;if(f.n==4)v=version(f.s);if(f.n==8)rs=f.s;}Tags t=readTags(ks,vs);if(!rail(t)&&!station(t))continue;cout<<"{\"type\":\"way\",\"id\":"<<id<<",\"version\":"<<v<<",\"nodes\":[";P r{rs};I ref=0;bool first=true;while(!r.end()){ref+=zz(r.v());if(!first)cout<<',';first=false;cout<<ref;}cout<<']';emitTags(t);cout<<"}\n";}
   if(!geometry&&obj.n==4){I id=0,v=0;S ks,vs,roles,refs,types;EACH(f,obj.s){if(f.n==1)id=f.v;if(f.n==2)ks=f.s;if(f.n==3)vs=f.s;if(f.n==4)v=version(f.s);if(f.n==8)roles=f.s;if(f.n==9)refs=f.s;if(f.n==10)types=f.s;}Tags t=readTags(ks,vs);if(tag(t,"public_transport")!="stop_area"&&!station(t))continue;cout<<"{\"type\":\"relation\",\"id\":"<<id<<",\"version\":"<<v<<",\"members\":[";P m{refs},r{roles},ty{types};I ref=0;bool first=true;while(!m.end()){ref+=zz(m.v());U typ=ty.v();if(typ>2)throw runtime_error("member type");if(!first)cout<<',';first=false;cout<<"{\"type\":";quote((const char*[]){"node","way","relation"}[typ]);cout<<",\"ref\":"<<ref<<",\"role\":";quote(st.at(r.v()));cout<<'}';}if(!ty.end()||!r.end())throw runtime_error("member mismatch");cout<<']';emitTags(t);cout<<"}\n";}
  }
 }
 if(!header)throw runtime_error("no OSMHeader");
}catch(exception& ex){cerr<<ex.what()<<'\n';return 2;}}
