import pathlib,sys
source,dest=map(pathlib.Path,sys.argv[1:3])
old=source.read_text()
needle='    if(measure(word)<=limit){current=word;continue;}\n'
assert old.count(needle)==1
new=r'''    // MVS and legacy NNBSP need the surrounding word for contextual shaping.
    // Keep that shaping unit intact; downstream fit sees its actual rectangle.
    if(measure(word)<=limit || /[\u180E\u202F]/u.test(word)){current=word;continue;}
'''
dest.parent.mkdir(parents=True,exist_ok=True)
dest.write_text(old.replace(needle,new))
