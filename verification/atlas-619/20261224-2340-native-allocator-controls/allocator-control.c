#define _GNU_SOURCE
#include <pthread.h>
#include <malloc.h>
#include <stdio.h>
#include <stdlib.h>
#include <unistd.h>
#include <string.h>
#include <assert.h>
static pthread_barrier_t barrier;
static void touch(void *p,size_t n) { volatile unsigned char *q=p;for(size_t i=0;i<n;i+=4096)q[i]=7; }
static void *worker(void *unused) {
  (void)unused;
  void *parts[64];for(int i=0;i<64;i++){parts[i]=malloc(65536);assert(parts[i]);touch(parts[i],65536);}
  pthread_barrier_wait(&barrier);pthread_barrier_wait(&barrier);
  for(int i=0;i<64;i++)free(parts[i]);
  pthread_barrier_wait(&barrier);pthread_barrier_wait(&barrier);return NULL;
}
static void snap(const char *name){
  struct mallinfo2 m=mallinfo2();
  printf("PHASE %s %zu %zu %zu %zu %zu\n",name,m.hblks,m.hblkhd,m.arena,m.uordblks,m.fordblks);FILE *f=fopen("/proc/self/smaps","r");assert(f);char buf[4096];while(fgets(buf,sizeof buf,f))fputs(buf,stdout);fclose(f);puts("ENDPHASE");fflush(stdout);
}
int main(void){
  assert(mallopt(M_MMAP_THRESHOLD,131072));
  snap("baseline");void *p=malloc(32*1024*1024);assert(p);touch(p,32*1024*1024);snap("large-live");free(p);snap("large-free");
  pthread_barrier_init(&barrier,NULL,3);pthread_t th[2];for(int i=0;i<2;i++)assert(!pthread_create(&th[i],NULL,worker,NULL));
  pthread_barrier_wait(&barrier);snap("arena-live");pthread_barrier_wait(&barrier);pthread_barrier_wait(&barrier);snap("arena-free");pthread_barrier_wait(&barrier);
  for(int i=0;i<2;i++)pthread_join(th[i],NULL);
  snap("arena-exit");return 0;
}
