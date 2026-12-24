import io,zipfile,json,base64
from PIL import Image
def package(body):
    spec=json.loads(body)
    stream=io.BytesIO()
    with zipfile.ZipFile(stream,'w',compression=zipfile.ZIP_DEFLATED) as z:
        views=[]
        for i,photo in enumerate(spec.pop('images')[:6]):
            data=base64.b64decode(photo['data'].split(',')[1],validate=True)
            im=Image.open(io.BytesIO(data))
            if im.format not in ('PNG','JPEG','WEBP'):raise ValueError('Unsupported image format')
            name='view_'+str(i+1)+'.'+im.format.lower()
            z.writestr(name,data)
            views.append(dict(path=name,angle=photo['angle']))
        spec['images']=views
        spec['label_status']='estimated draft, not verified ground truth'
        z.writestr('manifest.json',json.dumps(spec,indent=2))
    return stream.getvalue()
